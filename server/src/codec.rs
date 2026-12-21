//! Wire encoding for the relay: control messages use MessagePack and state updates use an opaque envelope.
//! `WireMessage` is the unit the writer task puts on the socket.

use std::sync::Arc;

use tokio::sync::{mpsc, OwnedSemaphorePermit, Semaphore};

pub const STATE_MAGIC: [u8; 4] = *b"SLNG";
pub const STATE_VERSION: u8 = 1;
pub const STATE_KIND: u8 = 1;
/// A frame for one seat only: the part of the state that seat alone may know (see `seat_header`).
pub const STATE_KIND_SEAT: u8 = 2;
pub const STATE_HEADER_BYTES: usize = 14;
/// A seat's frame has the header and then the seat it is for, two bytes, big endian.
pub const SEAT_HEADER_BYTES: usize = STATE_HEADER_BYTES + 2;

pub fn is_state_frame(bytes: &[u8]) -> bool {
    bytes.len() >= STATE_MAGIC.len() && bytes[..4] == STATE_MAGIC
}

/// A state frame contains the readable header followed by MessagePack `{patch, events}` bytes.
pub fn state_header(bytes: &[u8]) -> Option<(u64, &[u8])> {
    if bytes.len() <= STATE_HEADER_BYTES || bytes[..4] != STATE_MAGIC {
        return None;
    }
    if bytes[4] != STATE_VERSION || bytes[5] != STATE_KIND {
        return None;
    }
    let seq = u64::from_be_bytes(bytes[6..14].try_into().ok()?);
    Some((seq, &bytes[STATE_HEADER_BYTES..]))
}

/// A frame for one seat: the readable header, the seat it is for, and MessagePack bytes the relay never reads. The sequence is that
/// of the public frame it goes with. Gives the sequence, the seat and the payload.
pub fn seat_header(bytes: &[u8]) -> Option<(u64, usize, &[u8])> {
    if bytes.len() <= SEAT_HEADER_BYTES || bytes[..4] != STATE_MAGIC {
        return None;
    }
    if bytes[4] != STATE_VERSION || bytes[5] != STATE_KIND_SEAT {
        return None;
    }
    let seq = u64::from_be_bytes(bytes[6..14].try_into().ok()?);
    let seat = u16::from_be_bytes(bytes[14..16].try_into().ok()?);
    Some((seq, usize::from(seat), &bytes[SEAT_HEADER_BYTES..]))
}

/// Which of the two kinds of state frame this is, by its readable header.
#[derive(Debug, PartialEq)]
pub enum StateFrame {
    /// The host's state for everybody.
    Public { seq: u64 },
    /// The part of the state one seat alone may have.
    Seat { seq: u64, seat: usize },
}

/// The kind and routing of a state frame, or None when its header is not one the relay knows.
pub fn state_frame_kind(bytes: &[u8]) -> Option<StateFrame> {
    if let Some((seq, _)) = state_header(bytes) {
        return Some(StateFrame::Public { seq });
    }
    seat_header(bytes).map(|(seq, seat, _)| StateFrame::Seat { seq, seat })
}

#[cfg(any(test, kani))]
pub fn seat_frame(seq: u64, seat: u16, payload: &[u8]) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(SEAT_HEADER_BYTES + payload.len());
    bytes.extend_from_slice(&STATE_MAGIC);
    bytes.push(STATE_VERSION);
    bytes.push(STATE_KIND_SEAT);
    bytes.extend_from_slice(&seq.to_be_bytes());
    bytes.extend_from_slice(&seat.to_be_bytes());
    bytes.extend_from_slice(payload);
    bytes
}

#[cfg(any(test, kani))]
pub fn state_frame(seq: u64, payload: &[u8]) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(STATE_HEADER_BYTES + payload.len());
    bytes.extend_from_slice(&STATE_MAGIC);
    bytes.push(STATE_VERSION);
    bytes.push(STATE_KIND);
    bytes.extend_from_slice(&seq.to_be_bytes());
    bytes.extend_from_slice(payload);
    bytes
}

/// Encoded bytes on their way out. Shared, not copied, between every recipient of a fan-out: the
/// room lock only bumps a reference count, and the one copy a socket needs is made by its writer.
pub type Frame = Arc<[u8]>;

/// What a queued frame holds of the outbound byte budgets: its connection's and the relay's.
/// Dropped once the frame is on the socket, which hands both back.
pub struct Permits {
    _conn: OwnedSemaphorePermit,
    _total: OwnedSemaphorePermit,
}

/// The relay-wide outbound budget: what every connection's queue may hold together, so a crowd of
/// clients that stop reading cannot add their per-connection budgets up to more than the host has.
#[derive(Clone)]
pub struct OutboundPool(Arc<Semaphore>);

impl OutboundPool {
    pub fn new(bytes: usize) -> Self {
        Self(Arc::new(Semaphore::new(bytes)))
    }

    /// Take `bytes` from both budgets, or None (holding nothing) when either is spent.
    pub fn reserve(&self, conn: &Arc<Semaphore>, bytes: usize) -> Option<Permits> {
        let bytes = u32::try_from(bytes).ok()?;
        let conn = conn.clone().try_acquire_many_owned(bytes).ok()?;
        let total = self.0.clone().try_acquire_many_owned(bytes).ok()?;
        Some(Permits {
            _conn: conn,
            _total: total,
        })
    }

    #[cfg(test)]
    pub fn available(&self) -> usize {
        self.0.available_permits()
    }
}

impl Default for OutboundPool {
    fn default() -> Self {
        Self::new(DEFAULT_OUTBOUND_BYTES_TOTAL)
    }
}

/// A message the relay wants on the wire, as the writer task will send it.
pub enum WireMessage {
    /// MessagePack-encoded message, or a state envelope, with the budget it holds while queued.
    Binary(Frame, Option<Permits>),
    Ping(Vec<u8>),
    Pong(Vec<u8>),
    /// A policy close: a code plus a short reason (e.g. 1008 for the rate limit).
    CloseWith {
        code: u16,
        reason: &'static str,
    },
}

/// The outbound half of one client connection: room logic sends into this, the writer drains it.
/// Bounded by both message count and a per-connection byte semaphore; exhausting either closes
/// the connection so no frame is silently dropped.
pub type Outbound = mpsc::Sender<WireMessage>;

/// Maximum number of queued messages per connection.
pub const OUTBOUND_QUEUE: usize = 128;
/// Maximum queued binary payload per connection, including the frame in flight.
pub const OUTBOUND_BYTES: usize = 4 * 1024 * 1024;
/// Maximum queued binary payload of all connections together (`MAX_OUTBOUND_BYTES`). A frame
/// shared by many recipients counts once for each, so this errs on the safe side.
pub const DEFAULT_OUTBOUND_BYTES_TOTAL: usize = 512 * 1024 * 1024;

/// The largest message that is not a state envelope. The biggest real one, a long local game's
/// report, stays far below it; only the host's state may come near the frame limit.
pub const MAX_CONTROL_BYTES: usize = 256 * 1024;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn state_header_round_trips_sequence_and_leaves_payload_untouched() {
        let payload = [
            0x82, 0xa5, b'p', b'a', b't', b'c', b'h', 0x80, 0xa6, b'e', b'v', b'e', b'n', b't',
            b's', 0x90,
        ];
        let frame = state_frame(0x0102_0304_0506, &payload);
        assert!(is_state_frame(&frame));
        let (seq, forwarded_payload) = state_header(&frame).unwrap();
        assert_eq!(seq, 0x0102_0304_0506);
        assert_eq!(forwarded_payload, payload);
    }

    #[test]
    fn malformed_state_headers_are_not_parsed_as_envelopes() {
        assert!(!is_state_frame(b"SLN"));
        assert!(state_header(b"SLNG").is_none());

        let mut wrong_version = state_frame(1, &[0x80]);
        wrong_version[4] = STATE_VERSION + 1;
        assert!(is_state_frame(&wrong_version));
        assert!(state_header(&wrong_version).is_none());

        let mut wrong_kind = state_frame(1, &[0x80]);
        wrong_kind[5] = STATE_KIND + 1;
        assert!(state_header(&wrong_kind).is_none());
    }

    #[test]
    fn a_seat_frame_names_its_seat_in_the_header_and_is_not_a_public_frame() {
        let frame = seat_frame(7, 3, &[0x81, 0xa1, b's', 0x01]);
        assert!(is_state_frame(&frame));
        // The public parser does not take it for the state everybody gets.
        assert!(state_header(&frame).is_none());
        let (seq, seat, payload) = seat_header(&frame).unwrap();
        assert_eq!((seq, seat, payload), (7, 3, &[0x81, 0xa1, b's', 0x01][..]));
        assert_eq!(
            state_frame_kind(&frame),
            Some(StateFrame::Seat { seq: 7, seat: 3 })
        );
        assert_eq!(
            state_frame_kind(&state_frame(9, &[0x80])),
            Some(StateFrame::Public { seq: 9 })
        );
        // Without a payload, a short header or the wrong kind it is nothing.
        assert!(seat_header(&seat_frame(1, 0, &[])).is_none());
        assert!(seat_header(&frame[..SEAT_HEADER_BYTES - 1]).is_none());
        assert!(seat_header(&state_frame(1, &[0x80])).is_none());
    }

    #[test]
    fn websocket_queues_have_both_message_and_byte_limits() {
        assert_eq!(crate::codec::OUTBOUND_QUEUE, 128);
        assert_eq!(crate::codec::OUTBOUND_BYTES, 4 * 1024 * 1024);
        let pool = std::sync::Arc::new(tokio::sync::Semaphore::new(crate::codec::OUTBOUND_BYTES));
        let held = pool
            .clone()
            .try_acquire_many_owned(3 * 1024 * 1024)
            .unwrap();
        assert!(pool
            .clone()
            .try_acquire_many_owned(2 * 1024 * 1024)
            .is_err());
        drop(held);
    }

    #[test]
    fn a_reservation_takes_from_both_budgets_and_holds_nothing_when_either_is_spent() {
        let total = OutboundPool::new(100);
        let conn = Arc::new(Semaphore::new(60));
        let held = total.reserve(&conn, 50).unwrap();
        assert_eq!((total.available(), conn.available_permits()), (50, 10));
        // The connection's budget is spent: nothing is taken from the relay's.
        assert!(total.reserve(&conn, 20).is_none());
        assert_eq!(total.available(), 50);
        // The relay's budget is spent: the connection's comes back.
        let other = Arc::new(Semaphore::new(100));
        assert!(total.reserve(&other, 60).is_none());
        assert_eq!(other.available_permits(), 100);
        drop(held);
        assert_eq!((total.available(), conn.available_permits()), (100, 60));
    }
}

/// Proofs for `cargo kani`: every frame up to a few bytes past the seat header, not a sample of them.
#[cfg(kani)]
mod proofs {
    use super::*;

    /// Room for both headers and a payload byte, so every branch of the parsers is reached.
    const MAX_FRAME: usize = SEAT_HEADER_BYTES + 2;

    #[kani::proof]
    #[kani::unwind(19)] // MAX_FRAME + 1: the slice comparisons loop over a length the proof leaves open.
    fn the_header_parsers_take_any_bytes_and_hand_on_the_rest_untouched() {
        let bytes: [u8; MAX_FRAME] = kani::any();
        let len: usize = kani::any_where(|len| *len <= MAX_FRAME);
        let frame = &bytes[..len];
        if let Some((seq, payload)) = state_header(frame) {
            assert!(is_state_frame(frame) && !payload.is_empty());
            assert_eq!(seq.to_be_bytes(), frame[6..14]);
            assert_eq!(payload, &frame[STATE_HEADER_BYTES..]);
        }
        if let Some((seq, seat, payload)) = seat_header(frame) {
            assert!(is_state_frame(frame) && !payload.is_empty());
            assert_eq!(seq.to_be_bytes(), frame[6..14]);
            assert!(seat <= usize::from(u16::MAX));
            assert_eq!(payload, &frame[SEAT_HEADER_BYTES..]);
        }
        // A frame is meant for everybody or for one seat, never both.
        assert!(state_header(frame).is_none() || seat_header(frame).is_none());
    }

    #[kani::proof]
    #[kani::unwind(5)] // The four bytes of `STATE_MAGIC` compared, and one more.
    fn a_frame_the_host_builds_is_read_back_as_the_kind_it_is() {
        let seq: u64 = kani::any();
        let seat: u16 = kani::any();
        let bytes: [u8; 2] = kani::any();
        let payload = &bytes[..kani::any_where(|len: &usize| *len <= 2)];

        let public = state_frame(seq, payload);
        let for_seat = seat_frame(seq, seat, payload);
        if payload.is_empty() {
            // A header without a payload is nothing the relay forwards.
            assert!(state_frame_kind(&public).is_none());
            assert!(state_frame_kind(&for_seat).is_none());
        } else {
            assert_eq!(state_header(&public), Some((seq, payload)));
            assert_eq!(state_frame_kind(&public), Some(StateFrame::Public { seq }));
            assert_eq!(
                seat_header(&for_seat),
                Some((seq, usize::from(seat), payload))
            );
            let seat = usize::from(seat);
            assert_eq!(
                state_frame_kind(&for_seat),
                Some(StateFrame::Seat { seq, seat })
            );
        }
        assert!(seat_header(&public).is_none());
        assert!(state_header(&for_seat).is_none());
    }
}
