//! Passes: a short text the operator signs that says how many seats a room its bearer opens may have, and until when.
//! `<payload>.<signature>`, both base64url without padding; the payload is JSON (`{"v":1,"exp":<unix seconds>,"maxSeats":10}`)
//! and the signature (Ed25519) is over `SIGNED_PREFIX` followed by the encoded payload. A pass names nobody. While it is valid
//! it is a secret: nothing here or in the callers logs, stores or forwards it.

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine as _;
use ed25519_dalek::{Signature, VerifyingKey};
use serde_json::Value;

/// The most bytes a pass may have.
pub const MAX_PASS_BYTES: usize = 1024;
/// How long past its date a pass still counts, for clocks that differ.
pub const LEEWAY_SECS: u64 = 60;
/// What the signature covers ahead of the payload, so that the key's signature for something else is never a pass.
const SIGNED_PREFIX: &str = "slingshot-pass-v1.";

/// What a pass says, once its signature has been checked.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Pass {
    /// Unix seconds.
    pub expires: u64,
    pub max_seats: u64,
}

impl Pass {
    pub fn is_expired(&self, now: u64) -> bool {
        self.expires.saturating_add(LEEWAY_SECS) < now
    }
}

/// Why a pass was not taken, as the client is told.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    Expired,
    Invalid,
}

impl Refusal {
    pub fn as_str(self) -> &'static str {
        match self {
            Refusal::Expired => "expired",
            Refusal::Invalid => "invalid",
        }
    }
}

/// The operator's public keys (`PASS_KEYS`). A pass signed by any of them counts, so a key can be changed without a gap.
#[derive(Clone, Default)]
pub struct PassKeys(Vec<VerifyingKey>);

impl PassKeys {
    /// Base64url public keys separated by commas; empty for none. A key that cannot be read is an error, not one key fewer.
    pub fn parse(list: &str) -> Result<Self, String> {
        list.split(',')
            .map(str::trim)
            .filter(|key| !key.is_empty())
            .enumerate()
            .map(|(index, key)| {
                let bytes: [u8; 32] = URL_SAFE_NO_PAD
                    .decode(key)
                    .ok()
                    .and_then(|bytes| bytes.try_into().ok())
                    .ok_or_else(|| {
                        format!(
                            "PASS_KEYS: key {} is not 32 bytes of base64url without padding",
                            index + 1
                        )
                    })?;
                VerifyingKey::from_bytes(&bytes)
                    .ok()
                    .filter(|key| !key.is_weak())
                    .ok_or_else(|| format!("PASS_KEYS: key {} is no Ed25519 public key", index + 1))
            })
            .collect::<Result<_, _>>()
            .map(Self)
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// The signature first, then what the payload says: nothing of an unsigned text is read.
    pub fn check(&self, pass: &str, now: u64) -> Result<Pass, Refusal> {
        if pass.len() > MAX_PASS_BYTES {
            return Err(Refusal::Invalid);
        }
        let (payload, signature) = pass.split_once('.').ok_or(Refusal::Invalid)?;
        let signature = URL_SAFE_NO_PAD
            .decode(signature)
            .ok()
            .and_then(|bytes| Signature::from_slice(&bytes).ok())
            .ok_or(Refusal::Invalid)?;
        let signed = format!("{SIGNED_PREFIX}{payload}");
        if !self
            .0
            .iter()
            .any(|key| key.verify_strict(signed.as_bytes(), &signature).is_ok())
        {
            return Err(Refusal::Invalid);
        }
        let value: Value = URL_SAFE_NO_PAD
            .decode(payload)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .ok_or(Refusal::Invalid)?;
        let number = |key: &str| value.get(key).and_then(Value::as_u64);
        if number("v") != Some(1) {
            return Err(Refusal::Invalid);
        }
        let pass = Pass {
            expires: number("exp").ok_or(Refusal::Invalid)?,
            max_seats: number("maxSeats").ok_or(Refusal::Invalid)?,
        };
        if pass.is_expired(now) {
            return Err(Refusal::Expired);
        }
        Ok(pass)
    }
}

/// Unix seconds now.
pub fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |since| since.as_secs())
}

/// Signs passes for the tests, with keys made of one repeated byte.
#[cfg(test)]
pub mod testing {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    pub fn public_key(seed: u8) -> String {
        URL_SAFE_NO_PAD.encode(
            SigningKey::from_bytes(&[seed; 32])
                .verifying_key()
                .as_bytes(),
        )
    }

    /// A pass for the payload given as JSON text.
    pub fn sign(seed: u8, payload: &str) -> String {
        let payload = URL_SAFE_NO_PAD.encode(payload);
        let signature = SigningKey::from_bytes(&[seed; 32])
            .sign(format!("{SIGNED_PREFIX}{payload}").as_bytes());
        format!("{payload}.{}", URL_SAFE_NO_PAD.encode(signature.to_bytes()))
    }

    pub fn pass(seed: u8, expires: u64, max_seats: u64) -> String {
        sign(
            seed,
            &format!(r#"{{"v":1,"exp":{expires},"maxSeats":{max_seats}}}"#),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::testing::*;
    use super::*;

    const NOW: u64 = 1_900_000_000;

    fn keys() -> PassKeys {
        PassKeys::parse(&format!("{}, {}", public_key(1), public_key(2))).expect("two keys")
    }

    #[test]
    fn a_pass_of_either_key_is_read() {
        for seed in [1, 2] {
            assert_eq!(
                keys().check(&pass(seed, NOW + 10, 10), NOW),
                Ok(Pass {
                    expires: NOW + 10,
                    max_seats: 10
                })
            );
        }
    }

    #[test]
    fn a_field_the_relay_does_not_know_is_ignored() {
        let pass = sign(
            1,
            &format!(r#"{{"v":1,"exp":{NOW},"maxSeats":8,"modes":["x"]}}"#),
        );
        assert_eq!(keys().check(&pass, NOW).map(|p| p.max_seats), Ok(8));
    }

    #[test]
    fn anything_but_a_signed_pass_is_invalid() {
        let good = pass(1, NOW + 10, 10);
        let (_, signature) = good.split_once('.').unwrap();
        let other =
            URL_SAFE_NO_PAD.encode(format!(r#"{{"v":1,"exp":{},"maxSeats":10}}"#, NOW + 1000));
        let long = sign(
            1,
            &format!(
                r#"{{"v":1,"exp":{NOW},"maxSeats":8,"pad":"{}"}}"#,
                "x".repeat(MAX_PASS_BYTES)
            ),
        );
        for bad in [
            format!("{other}.{signature}"),
            pass(3, NOW + 10, 10),
            "no pass at all".into(),
            "a.b".into(),
            String::new(),
            format!("{good}.more"),
            long,
            sign(1, "not json"),
            sign(1, &format!(r#"{{"v":2,"exp":{NOW},"maxSeats":8}}"#)),
            sign(1, r#"{"v":1,"maxSeats":8}"#),
            sign(1, &format!(r#"{{"v":1,"exp":{NOW}}}"#)),
        ] {
            assert_eq!(keys().check(&bad, NOW), Err(Refusal::Invalid), "{bad}");
        }
    }

    #[test]
    fn a_date_in_the_past_is_expired_after_the_leeway() {
        let pass = pass(1, NOW, 10);
        assert!(keys().check(&pass, NOW + LEEWAY_SECS).is_ok());
        assert_eq!(
            keys().check(&pass, NOW + LEEWAY_SECS + 1),
            Err(Refusal::Expired)
        );
    }

    #[test]
    fn a_key_that_cannot_be_read_is_an_error() {
        assert!(PassKeys::parse("").expect("none").is_empty());
        for bad in ["abc", "not base64!", &format!("{},AAAA", public_key(1))] {
            assert!(PassKeys::parse(bad).is_err(), "{bad}");
        }
    }
}
