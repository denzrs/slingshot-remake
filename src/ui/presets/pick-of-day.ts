import { t, type Key } from '../../platform/i18n';
import type { HandpickedId, HandpickedPreset } from './match-presets';
import { nextSpaceArtId, spaceArt } from '../menu/space-art';
import { ANOMALY_COLORS } from '../../render/anomaly-art';
import type { AnyAnomaly } from '../../sim/anomalies';
import type { Anomaly } from '../../sim/config';
import './pick-of-day.css';

export const pickName = (pick: HandpickedPreset): string => t(`preset.pick.${pick.id}`);
// Preset creation guarantees valid mode/id pairs, though the interface stores them as separate unions.
export const pickHint = (pick: HandpickedPreset): string => t(`preset.pick.${pick.mode}.${pick.id}` as Key);

const COLORS: Record<HandpickedId, string> = {
  pinballRiot: '#ffad65',
  blindSonar: '#8edbff',
  siegeRun: '#ff806e',
  spacetimeRift: '#bba6f1',
  nebulaLock: '#c29aff',
  singlePlanetMayhem: '#ff7166',
  orbitalSniper: '#6fe3c8',
  solarSailer: '#f2c46d',
  eclipseRicochet: '#a5cdff',
  totalEclipse: '#ff8660',
  cosmicMaelstrom: '#d29bff',
  hyperOrbit: '#ffad65',
  escapeVelocity: '#6fe3c8',
  horizonShadow: '#8ec3df',
  gravityCentrifuge: '#f4a47c',
  planetEater: '#e28b7c',
  singularityBlitz: '#c5a4ff',
  deathSpiral: '#ff7466',
  bubbleWrap: '#6fe3c8',
  hostileArchitecture: '#ff806e',
  noForwardingAddress: '#8ec3df',
  theUnlearning: '#c29aff',
  ringRoad: '#6fe3c8',
  lapRecord: '#f2c46d',
  eventLoop: '#b99cff',
  // The anomaly combinations share the red of an anomaly.
  pinballKing: '#ff6f6f',
  supernova: '#ff6f6f',
  bigBang: '#ff6f6f',
  theCollapse: '#ff6f6f',
  chainReaction: '#e57474',
  secondChance: '#d0dfff',
  // Dark Matter's violet.
  blackout: '#8b6cf0',
  echolocation: '#8b6cf0',
  blindFuse: '#8b6cf0',
};

/** Original flight chart for each authored daily combination. */
export function pickArt(pick: HandpickedPreset): SVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 320 196');
  svg.setAttribute('class', 'mode-art');
  svg.setAttribute('aria-hidden', 'true');

  const artId = nextSpaceArtId('pick');
  const art = spaceArt(artId);
  const c = COLORS[pick.id];
  const line = (d: string, width = 2, dash = '') => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${width}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
  const planet = (x: number, y: number, r: number, ghost = false, warm = false) => art.planet(x, y, r, warm, ghost);
  const ship = (x: number, y: number, angle: number, color = c, scale = .78) => art.ship(x, y, angle, color, scale);
  const portal = (x: number, y: number, rx = 9, ry = 17) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${c}" fill-opacity=".1" stroke="${c}" stroke-width="2"/><ellipse cx="${x}" cy="${y}" rx="${rx - 3}" ry="${ry - 5}" fill="none" stroke="${c}" stroke-opacity=".45"/>`;
  const cannon = (x: number, y: number, angle: number) => `<g transform="translate(${x} ${y}) rotate(${angle})"><circle r="7" fill="#183246" stroke="${c}"/><path d="M0-4v-13" stroke="${c}" stroke-width="3" stroke-linecap="round"/><path d="M-5 4 0 1 5 4" fill="none" stroke="${c}" stroke-width="1.5"/></g>`;
  const cloud = (x: number, y: number, rx: number, ry: number) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${c}" fill-opacity=".11" stroke="${c}" stroke-opacity=".6" stroke-dasharray="4 5"/><ellipse cx="${x}" cy="${y}" rx="${rx * .65}" ry="${ry * .55}" fill="none" stroke="${c}" stroke-opacity=".28"/>`;

  const trace = (d: string, width = 2, dash = '', color = c, opacity = 1) => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" opacity="${opacity}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
  const unstablePlanet = (x: number, y: number, r: number) => `${planet(x, y, r)}
    <circle cx="${x}" cy="${y}" r="${r * 1.7}" fill="url(#${artId}-unstable)"/>
    <circle cx="${x}" cy="${y}" r="${r + 2}" fill="none" stroke="#c32440" stroke-width="1.8"/>
    <circle cx="${x}" cy="${y}" r="${r + 8}" fill="none" stroke="#c32440" stroke-opacity=".3"/>`;
  const whiteHole = (x: number, y: number, r: number) => `${art.singularity(x, y, r)}
    <ellipse cx="${x}" cy="${y}" rx="${r * .38}" ry="${r * .72}" transform="rotate(24 ${x} ${y})" fill="#edf7ff" fill-opacity=".16" stroke="#edf7ff" stroke-width="2"/>
    <ellipse cx="${x}" cy="${y}" rx="${r * .17}" ry="${r * .48}" transform="rotate(24 ${x} ${y})" fill="#fff" fill-opacity=".75"/>`;
  /**
   * Dark Matter over the chart: everything under it is hidden, but where the shots in `tracks` (path, width) tore
   * it open, and those edges glow faintly in the anomaly's violet. Drawn last, over the scene it hides.
   */
  const darkness = (tracks: readonly (readonly [string, number])[]): string => {
    const dm = ANOMALY_COLORS.darkMatter;
    const cut = (color: string, grow: number) => tracks.map(([d, w]) => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${w + grow}" stroke-linecap="round" stroke-linejoin="round"/>`).join('');
    return `<defs>
        <mask id="${artId}-dark"><rect width="320" height="196" fill="#fff"/>${cut('#000', 0)}</mask>
        <mask id="${artId}-rim">${cut('#fff', 7)}${cut('#000', 0)}</mask>
        <radialGradient id="${artId}-murk" cx=".6" cy=".4" r=".8"><stop offset="0" stop-color="#160f2c"/><stop offset="1" stop-color="#05040b"/></radialGradient>
      </defs>
      <rect x="4" y="6" width="312" height="184" rx="22" fill="url(#${artId}-murk)" fill-opacity=".94" mask="url(#${artId}-dark)"/>
      <g mask="url(#${artId}-rim)">${cut(dm, 7)}</g>
      <g fill="none" stroke="${dm}" stroke-opacity=".18" mask="url(#${artId}-dark)"><circle cx="58" cy="44" r="16"/><circle cx="262" cy="150" r="22"/><circle cx="200" cy="40" r="10"/></g>`;
  };
  /** The red warning on a ship a rival's shot came close to. */
  const found = (x: number, y: number) => `<g fill="none" stroke="#ff5a6e"><circle cx="${x}" cy="${y}" r="12" stroke-width="1.6"/><circle cx="${x}" cy="${y}" r="19" stroke-opacity=".5"/><circle cx="${x}" cy="${y}" r="26" stroke-opacity=".22"/></g>`;
  const modeMark = pick.mode === 'solar' ? art.sun(267, 40, .48) : pick.mode === 'horizon' ? art.singularity(267, 40, 12) : '';
  /** A stroke for each anomaly in play, each in its own corner of the chart. */
  const anomalyMarks = (anomalies: readonly AnyAnomaly[]): string => {
    const marks: Record<Anomaly, string> = {
      whiteHole: `<ellipse cx="160" cy="100" rx="12" ry="24" fill="none" stroke="#d9e6ff"/>`,
      unstable: unstablePlanet(88, 132, 17),
      // Dark Matter: a dark cloud in a corner, a track torn through it.
      darkMatter: `<ellipse cx="62" cy="150" rx="40" ry="26" fill="#07050f" fill-opacity=".85" stroke="${ANOMALY_COLORS.darkMatter}" stroke-opacity=".6"/>
        ${trace('M26 168Q60 146 98 140', 6, '', '#0b1a33')}${trace('M26 168Q60 146 98 140', 1.4, '', ANOMALY_COLORS.darkMatter, .8)}`,
      // Trick Shots Only: up to the wall, off it with a flash, and only then on to the target.
      trickShots: `<path d="M300 22v124" stroke="${ANOMALY_COLORS.trickShots}" stroke-width="2" opacity=".6"/>
        ${trace('M34 150Q170 76 300 56L236 28', 1.8, '', ANOMALY_COLORS.trickShots)}${spark(300, 56)}${ship(34, 150, 70, '#e8e4d8')}`,
      // Pinball: a ball comes off a planet in a V.
      pinball: `${planet(92, 60, 12)}${trace('M28 22L84 50L134 22', 1.8, '', ANOMALY_COLORS.pinball)}
        <circle cx="84" cy="50" r="9" fill="none" stroke="${ANOMALY_COLORS.pinball}" opacity=".6"/>`,
      // Time Fuse: a dashed flight that ends in a blast, with nothing hit.
      fuse: `${trace('M108 182Q150 150 222 160', 1.6, '4 4', ANOMALY_COLORS.fuse)}
        <circle cx="236" cy="160" r="16" fill="${ANOMALY_COLORS.fuse}" opacity=".18"/><circle cx="236" cy="160" r="10" fill="none" stroke="${ANOMALY_COLORS.fuse}" stroke-width="2"/>
        <path d="M236 138v-8M236 182v8M214 160h-8M258 160h8" stroke="${ANOMALY_COLORS.fuse}" stroke-width="2"/>`,
      // Fusion: two shots meet, and one heavier shot in both colours flies on.
      fusion: `${trace('M196 30L232 64', 1.5, '', '#6fe3c8')}${trace('M268 22L232 64', 1.5, '', '#ffad65')}
        ${trace('M232 64L270 104', 4, '', ANOMALY_COLORS.fusion)}
        <circle cx="270" cy="104" r="6" fill="${ANOMALY_COLORS.fusion}"/><circle cx="270" cy="104" r="10" fill="none" stroke="#ffad65" opacity=".7"/>`,
    };
    return anomalies.map((anomaly) => (marks as Record<string, string>)[anomaly] ?? '').join('');
  };
  const spark = (x: number, y: number, color = '#ffe4a7') => `<g transform="translate(${x} ${y})" stroke="${color}" stroke-width="1.5"><path d="M-7 0H7M0-7V7m-4-4 8 8m0-8-8 8"/><circle r="2.5" fill="${color}"/></g>`;

  const scenes: Record<HandpickedId, string> = {
    pinballRiot: `${line('M25 44 295 44 295 150 25 150 25 44', 1.5, '5 7')}${planet(92, 82, 13)}${planet(229, 120, 16)}${line('M30 126Q68 162 86 110T145 80Q188 64 214 102T289 60')}${line('M35 65Q72 33 102 79T175 130Q226 155 282 92', 1.4)}${ship(30, 126, 45)}${ship(289, 60, -118)}`,
    blindSonar: `${planet(86, 67, 15, true)}${planet(230, 83, 18, true)}${planet(173, 143, 13, true)}<circle cx="81" cy="111" r="25" fill="none" stroke="${c}" stroke-opacity=".35"/><circle cx="81" cy="111" r="44" fill="none" stroke="${c}" stroke-opacity=".2"/><path d="M81 111 128 78" stroke="${c}" stroke-width="2"/>${line('M22 161Q68 154 111 89T209 93 294 51', 2.2, '17 5 3 6')}${ship(22, 161, -18)}`,
    siegeRun: `${planet(75, 66, 16)}${planet(247, 129, 17)}${planet(179, 58, 11)}${cannon(75, 66, -45)}${cannon(247, 129, 118)}<path d="M34 127Q89 95 127 122T206 106 286 70" fill="none" stroke="${c}" stroke-width="2" stroke-dasharray="2 5"/><path d="m123 88 14 14m0-14-14 14M206 143l14 14m0-14-14 14" stroke="${c}" stroke-width="2"/>${ship(34, 127, -55)}`,
    spacetimeRift: `${portal(74, 123, 12, 20)}${portal(245, 64, 12, 20)}${art.singularity(169, 95, 17)}${line('M28 57Q84 42 97 111T183 137Q222 138 242 79T291 143')}${line('M30 157Q92 172 115 97T228 54', 1.2, '3 6')}${ship(28, 57, 78)}`,
    nebulaLock: `${cloud(143, 100, 68, 40)}${cloud(235, 72, 37, 24)}${planet(71, 131, 15)}${line('M25 148Q91 131 127 100T203 84 290 46', 3)}${line('M28 154Q95 142 137 112T217 93', 1, '2 6')}<circle cx="140" cy="101" r="4" fill="#d9fbff"/>${ship(25, 148, -35)}`,
    singlePlanetMayhem: `${planet(160, 100, 21)}${line('M31 45Q83 15 124 70T199 132Q241 165 288 116', 2.5)}${line('M31 150Q88 177 126 123T202 64Q247 28 289 70', 2, '5 5')}<path d="M160 59v-17m0 116v-17m-41-41h-17m116 0h-17" stroke="${c}" stroke-opacity=".7"/>${ship(31, 45, 50)}${ship(289, 70, -125)}`,
    orbitalSniper: `${planet(83, 64, 14)}${planet(249, 132, 18)}${cannon(83, 64, 155)}<ellipse cx="160" cy="98" rx="116" ry="55" fill="none" stroke="${c}" stroke-opacity=".25"/><path d="M97 67Q157 38 211 82" fill="none" stroke="${c}" stroke-width="1.5" stroke-dasharray="3 5"/><path d="M99 68 240 126" stroke="${c}" stroke-opacity=".7" stroke-dasharray="4 4"/>${ship(222, 120, -165)}`,
    solarSailer: `${cloud(113, 96, 42, 29)}${cloud(214, 105, 39, 25)}${planet(70, 132, 12)}${planet(260, 59, 13, false, true)}<path d="M26 157Q73 154 87 111T138 67Q182 43 207 91T291 54" fill="none" stroke="${c}" stroke-width="2.5"/><path d="M29 167Q77 166 95 121T145 76" fill="none" stroke="${c}" stroke-width="1" stroke-opacity=".35"/>${ship(26, 157, -38)}`,
    eclipseRicochet: `${portal(68, 98, 8, 14)}${portal(255, 103, 8, 14)}${planet(139, 58, 12)}${planet(199, 143, 16)}${line('M21 39 299 39 299 158 21 158 21 39', 1.4, '4 7')}${line('M25 141Q75 136 73 88T136 51Q187 38 217 86T292 55')}${ship(25, 141, -12)}`,
    totalEclipse: `<ellipse cx="160" cy="98" rx="122" ry="61" fill="none" stroke="${c}" stroke-opacity=".3" stroke-dasharray="2 7"/><ellipse cx="160" cy="98" rx="82" ry="40" fill="none" stroke="${c}" stroke-opacity=".2" stroke-dasharray="2 6"/>${planet(53, 101, 11, true)}${planet(247, 89, 15, true)}${planet(147, 42, 9, true)}${line('M25 152Q78 166 120 118T208 75 293 49', 2, '22 4 2 8')}${ship(25, 152, -26)}`,
    cosmicMaelstrom: `${planet(83, 61, 12)}${art.singularity(206, 104, 22, 31)}<ellipse cx="160" cy="98" rx="124" ry="57" fill="none" stroke="${c}" stroke-opacity=".22"/><path d="M31 144Q91 166 126 105T178 78Q227 67 285 124" fill="none" stroke="${c}" stroke-width="2"/>${ship(31, 144, -18)}`,
    hyperOrbit: `${line('M20 43 300 43 300 153 20 153 20 43', 1.3, '5 6')}${planet(91, 70, 12)}${planet(234, 130, 15)}${line('M22 135Q48 50 111 54T187 140Q217 169 268 99T295 61', 3)}${line('M27 160Q62 89 112 91T188 56Q233 37 291 94', 1.2, '8 4')}${ship(22, 135, -70)}<path d="m57 52 13 4-11 8m192 67 13 4-11 8" fill="none" stroke="${c}"/>`,
    escapeVelocity: `${line('M24 154Q115 178 139 121T180 75Q207 39 239 62T276 109')}${line('M34 144Q111 153 142 116T185 83', 1.2, '3 6')}<ellipse cx="164" cy="98" rx="59" ry="24" transform="rotate(-23 164 98)" fill="none" stroke="${c}" stroke-opacity=".42"/>${planet(91, 66, 12)}${planet(238, 139, 13)}${ship(24, 154, -35)}`,
    horizonShadow: `${portal(65, 128, 9, 18)}${portal(256, 62, 9, 18)}<ellipse cx="160" cy="98" rx="77" ry="29" transform="rotate(-25 160 98)" fill="none" stroke="${c}" stroke-opacity=".36" stroke-dasharray="2 7"/>${line('M28 50Q90 47 98 115T171 131Q221 140 250 78T291 149', 2, '15 5 2 8')}${ship(28, 50, 75)}`,
    gravityCentrifuge: `${planet(81, 66, 13)}${planet(244, 125, 14)}<ellipse cx="160" cy="98" rx="114" ry="54" fill="none" stroke="${c}" stroke-opacity=".28"/><ellipse cx="160" cy="98" rx="76" ry="34" transform="rotate(-18 160 98)" fill="none" stroke="${c}" stroke-opacity=".48"/><path d="M47 120Q79 158 111 126T149 82Q173 53 205 75T273 103" fill="none" stroke="${c}" stroke-width="2.5"/><path d="M160 36v18m0 88v18m-106-62h20m172 0h20" stroke="${c}" stroke-width="1.5"/>${ship(47, 120, 39)}`,
    planetEater: `${planet(68, 56, 13)}${planet(251, 58, 16, false, true)}${planet(66, 146, 11)}${planet(259, 144, 12, false, true)}${line('M80 63Q121 80 143 91M239 65Q205 83 180 92M78 139Q116 119 142 106M246 135Q204 114 180 105', 1.5, '4 5')}`,
    singularityBlitz: `${planet(84, 119, 15)}<path d="M24 38 296 38 296 158 24 158 24 38" fill="none" stroke="${c}" stroke-opacity=".3" stroke-dasharray="4 6"/><path d="M86 120Q110 141 143 114T175 78Q213 55 268 85" fill="none" stroke="${c}" stroke-width="2.5"/>${ship(268, 85, -110)}`,
    deathSpiral: `${planet(68, 56, 12)}${planet(250, 62, 13, false, true)}${planet(246, 144, 11)}<path d="M37 131Q71 156 102 127T126 86Q139 48 180 59T218 101Q216 131 181 132Q150 132 151 104Q152 82 174 84Q190 86 186 101" fill="none" stroke="${c}" stroke-width="2.3"/><path d="M30 155Q71 176 110 143T130 87" fill="none" stroke="${c}" stroke-opacity=".45" stroke-dasharray="3 6"/>${ship(37, 131, 22)}`,
    bubbleWrap: `${trace('M20 36H300V162H20', 1, '4 7', '#ffad65', .32)}
      ${art.planet(95, 62, 17)}${art.planet(259, 147, 10, true)}
      <circle cx="220" cy="96" r="34" fill="${c}" fill-opacity=".05" stroke="${c}" stroke-width="1.7"/>
      <path d="M196 72A34 34 0 0 1 243 72" fill="none" stroke="#b9ffea" stroke-width="3" opacity=".6"/>
      ${trace('M29 144Q58 154 84 130', 2.3, '', '#ffad65')}
      ${trace('M84 130Q119 111 150 71T237 48L283 36 298 63', 1.8, '', '#ffad65')}
      ${trace('M84 130Q139 143 186 100Q164 82 154 57', 2, '', '#ffad65')}
      ${trace('M84 130Q133 169 188 151T274 112', 1.8, '', '#ffad65')}
      <circle cx="84" cy="130" r="3" fill="#ffe4a7"/>${spark(186, 100)}
      ${ship(29, 144, 73, '#ffad65')}${ship(220, 96, -70)}`,
    hostileArchitecture: `${art.planet(74, 59, 12)}${art.planet(262, 144, 16, true)}${art.planet(220, 49, 9)}
      ${art.planet(137, 113, 28)}
      <g fill="none" stroke="${c}"><circle cx="133" cy="85" r="42" stroke-opacity=".17" stroke-dasharray="3 5"/><circle cx="133" cy="85" r="29" stroke-opacity=".3"/><circle cx="133" cy="85" r="16" fill="${c}" fill-opacity=".07" stroke-opacity=".55"/></g>
      <g transform="translate(133 85) rotate(22)"><circle r="7" fill="#183246" stroke="${c}"/><path d="M0-4v-15" stroke="${c}" stroke-width="3" stroke-linecap="round"/><path d="M-6 5 0 1 6 5" fill="none" stroke="${c}" stroke-width="1.5"/></g>
      ${trace('M281 74 158 104', 1.5, '5 5')}${trace('M281 74 158 104', 5, '', c, .1)}
      ${trace('m151 91-10 16 8 8-14 12 3 13', 2.2, '', '#ffad65')}
      ${trace('m166 112 8 2m-9 13 7 6m-20 13 2 6', 1.6, '', '#ffad65')}
      ${spark(158, 104)}${ship(281, 74, -104)}
      ${trace('M44 155Q75 162 91 130T109 91', 1.5, '3 5', '#6fe3c8')}`,
    noForwardingAddress: `${art.singularity(160, 98, 27)}${art.planet(246, 144, 12)}
      <ellipse cx="160" cy="98" rx="110" ry="57" fill="none" stroke="${c}" stroke-opacity=".14"/>
      <g opacity=".35" fill="none" stroke="${c}" stroke-dasharray="2 3"><path d="M60 125 72 140 63 139 58 148Z"/><circle cx="63" cy="137" r="20"/></g>
      ${trace('M24 69Q48 85 63 137', 1.7, '', '#ffad65')}${spark(63, 137, '#ffad65')}
      ${trace('M81 126Q90 107 102 93', 1.2, '2 8', c, .25)}
      ${trace('M210 68Q221 55 239 52', 1.2, '2 7', c, .45)}
      <circle cx="257" cy="57" r="21" fill="${c}" fill-opacity=".035" stroke="${c}" stroke-opacity=".6"/>
      <path d="M239 48a21 21 0 0 1 24-11m10 30a21 21 0 0 1-24 11" fill="none" stroke="${c}" stroke-width="2"/>
      ${ship(257, 57, 60)}
      <g fill="${c}" opacity=".55"><circle cx="237" cy="78" r="1.6"/><circle cx="230" cy="82" r="1"/><circle cx="223" cy="86" r=".7"/></g>`,
    theUnlearning: `<g fill="none" stroke="#f2c46d" stroke-opacity=".2"><ellipse cx="160" cy="98" rx="62" ry="34"/><ellipse cx="160" cy="98" rx="112" ry="60"/></g>
      ${art.sun(160, 98)}${art.planet(229, 62, 15)}${art.planet(112, 147, 11)}
      <circle cx="229" cy="62" r="21" fill="none" stroke="${c}" stroke-opacity=".75" stroke-dasharray="3 4"/>
      <g fill="none" stroke="${c}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M229 35V23m-4 5 4-5 4 5M256 62h12m-5-4 5 4-5 4M246 80l9 9m-7 0h7v-7"/></g>
      ${trace('M29 149Q65 166 89 115T151 44Q174 29 190 49', 2, '', '#6fe3c8')}
      ${trace('M190 49Q201 64 204 81', 1.2, '3 5', '#6fe3c8', .25)}
      ${trace('M190 49Q192 31 213 23T290 29', 2, '', '#6fe3c8')}
      ${trace('m280 24 10 5-11 2', 1.6, '', '#6fe3c8')}
      ${ship(29, 149, 70, '#6fe3c8')}${ship(278, 138, -85, c, .7)}`,
    ringRoad: `${line('M25 44 295 44 295 150 25 150 25 44', 1.5, '5 7')}${planet(135, 84, 14)}${planet(213, 122, 12)}<path d="M295 62q11 16 0 32M25 62q-11 16 0 32" fill="none" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/>${line('M62 132Q148 160 232 112T295 78')}${line('M25 78Q58 62 100 70', 2)}<path d="m92 62 10 8-12 3" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round"/>${ship(62, 132, -18)}${ship(114, 70, 170, '#ffad65')}`,
    lapRecord: `${line('M25 44 295 44 295 150 25 150 25 44', 1.5, '5 7')}${planet(78, 100, 13)}${planet(252, 96, 15, false, true)}<path d="M198 44q16 -11 32 0M198 150q16 11 32 0" fill="none" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/>${line('M52 124Q118 96 168 66T214 44')}${line('M214 150Q226 134 241 112', 2)}<path d="m232 118 9-8 2 12" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round"/>${ship(52, 124, 28)}${ship(248, 96, 105, '#ffad65')}`,
    pinballKing: anomalyMarks(pick.rules.anomalies),
    supernova: anomalyMarks(pick.rules.anomalies),
    bigBang: `${modeMark}${unstablePlanet(78, 120, 18)}${unstablePlanet(247, 96, 15)}
      ${trace('M27 38Q66 10 116 71L158 98', 2, '', '#6fe3c8')}${trace('M37 167Q117 173 158 98', 2, '', '#ffad65')}
      <circle cx="158" cy="98" r="34" fill="#b02f47" fill-opacity=".15"/><circle cx="158" cy="98" r="23" fill="none" stroke="#d44960" stroke-dasharray="4 4"/>
      ${spark(158, 98)}${trace('M158 49V34M158 147v17M109 98H93M207 98h17M123 63l-12-12M193 133l12 12M193 63l12-12M123 133l-12 12', 2)}
      ${ship(27, 38, 55, '#6fe3c8')}${ship(37, 167, -45, '#ffad65')}`,
    theCollapse: `${whiteHole(160, 98, 26)}${anomalyMarks(pick.rules.anomalies)}
      ${trace('M112 90Q104 127 150 136T203 97Q202 60 163 60', 1.3, '3 5', '#edf7ff', .55)}`,
    chainReaction: `${modeMark}${unstablePlanet(91, 78, 20)}${unstablePlanet(232, 124, 23)}${unstablePlanet(166, 49, 11)}
      ${trace('M30 152L77 97L145 154L212 103L288 44', 2.3, '', ANOMALY_COLORS.pinball)}
      ${trace('M77 97L125 26M212 103L283 162', 1.4, '4 4', '#ffad65')}
      ${spark(77, 97, '#e57474')}${spark(212, 103, '#e57474')}${ship(30, 152, 42)}`,
    secondChance: `${modeMark}${whiteHole(160, 98, 29)}${planet(82, 60, 12)}${planet(237, 145, 15)}
      ${trace('M28 158Q72 172 105 136T154 101', 2, '', '#8fa3c4')}
      <ellipse cx="295" cy="64" rx="7" ry="26" fill="#edf7ff" fill-opacity=".18" stroke="#edf7ff" stroke-width="2"/>
      ${trace('M291 64Q257 35 224 65T176 159', 2.4, '', '#edf7ff')}
      ${trace('M190 150L176 161L173 143', 2, '', '#edf7ff')}${spark(286, 64, '#edf7ff')}${ship(28, 158, 60)}`,
    // Blackout: the field under the matter, one shot's track torn through it, a rival half seen in it, and the shooter found.
    blackout: `${modeMark}${planet(118, 108, 16)}${planet(232, 66, 13)}${planet(70, 58, 11)}${ship(198, 132, -150, '#6fe3c8')}
      ${trace('M34 160Q88 168 112 128T196 86Q244 70 296 30', 2, '', '#ffad65')}${ship(34, 160, -20, '#ffad65')}
      ${darkness([['M34 160Q88 168 112 128T196 86Q244 70 296 30', 30]])}${found(34, 160)}`,
    // Echolocation: a shot banks off the walls and a planet, and every leg of it lights the dark.
    echolocation: `${line('M20 36H300V162H20Z', 1.4, '5 7')}${planet(150, 120, 14)}${planet(244, 70, 12)}${ship(268, 134, -140, '#6fe3c8')}
      ${trace('M34 60L138 112L196 36L300 98L262 162', 2, '', ANOMALY_COLORS.pinball)}${ship(34, 60, 30, '#ffad65')}
      ${darkness([['M34 60L138 112L196 36L300 98L262 162', 26]])}`,
    // Blind Fuse: a shot goes off in the dark; the blast clears a round hole where it did.
    blindFuse: `${modeMark}${planet(96, 70, 13)}${planet(230, 136, 15)}${ship(224, 70, -160, '#6fe3c8')}
      ${trace('M36 150Q110 160 160 120T214 84', 1.8, '4 4', ANOMALY_COLORS.fuse)}${ship(36, 150, -15, '#ffad65')}
      ${darkness([['M36 150Q110 160 160 120T214 84', 24], ['M214 84h.1', 64]])}
      <circle cx="214" cy="84" r="12" fill="none" stroke="${ANOMALY_COLORS.fuse}" stroke-width="2"/><path d="M214 64v-7M214 104v7M194 84h-7M234 84h7" stroke="${ANOMALY_COLORS.fuse}" stroke-width="2"/>${found(224, 70)}`,

    eventLoop: `${line('M25 44 295 44 295 150 25 150 25 44', 1.5, '5 7')}${planet(86, 66, 11)}<path d="M25 100q-11 16 0 32M295 100q11 16 0 32" fill="none" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/>${line('M70 140Q50 126 25 116')}${line('M295 116Q250 112 224 94T186 84', 2)}<path d="m196 80-11 5 8 8" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round"/><g fill="${c}" opacity=".5"><circle cx="205" cy="92" r="1.6"/><circle cx="214" cy="97" r="1.1"/></g>${ship(70, 140, 175)}`,
  };

  const background = '<g fill="#e8e4d8" opacity=".4"><circle cx="32" cy="25" r="1"/><circle cx="107" cy="33" r="1.5"/><circle cx="281" cy="99" r="1"/><circle cx="190" cy="169" r="1"/><circle cx="65" cy="176" r="1"/></g>';
  // Scenes with their own field already include any sun, singularity or open space they need.
  const hasOwnField = ['bubbleWrap', 'hostileArchitecture', 'noForwardingAddress', 'theUnlearning', 'bigBang', 'theCollapse', 'chainReaction', 'secondChance', 'blackout', 'blindFuse'].includes(pick.id);
  const modeField = hasOwnField ? '' : pick.mode === 'horizon'
    ? art.singularity(160, 98, 27)
    : pick.mode === 'solar'
      ? `<g fill="none" stroke="#f2c46d" stroke-opacity=".23"><ellipse cx="160" cy="98" rx="62" ry="34"/><ellipse cx="160" cy="98" rx="104" ry="56"/></g>${art.sun(160, 98)}`
      : '<ellipse cx="160" cy="98" rx="110" ry="58" fill="none" stroke="#b4c8d4" stroke-opacity=".14"/>';
  // An anomaly bends the chart itself: a red ring round the field, tilted the other way from Mayhem's.
  const anomaly = pick.rules.anomalies.length
    ? '<ellipse cx="160" cy="98" rx="138" ry="52" transform="rotate(-24 160 98)" fill="none" stroke="#ff5a6e" stroke-dasharray="2 7" stroke-opacity=".6"/>'
    : '';
  const mayhem = pick.rules.mayhem > 0
    ? '<ellipse cx="160" cy="98" rx="135" ry="48" transform="rotate(32 160 98)" fill="none" stroke="#ff8660" stroke-dasharray="4 9" stroke-opacity=".65"/>'
    : '';
  svg.innerHTML = `${art.defs}<defs><radialGradient id="${artId}-unstable"><stop offset=".35" stop-color="#740b20" stop-opacity=".05"/><stop offset=".6" stop-color="#ae1532" stop-opacity=".4"/><stop offset="1" stop-color="#740b20" stop-opacity="0"/></radialGradient></defs>${art.glow}${background}${modeField}${mayhem}${anomaly}<g>${scenes[pick.id]}</g>`;
  return svg;
}
