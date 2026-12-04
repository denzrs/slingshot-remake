import type { FactNames } from '../../net/statsFacts';
import { anomalyName } from '../../render/anomaly-art';
import { powerUpName } from '../../render/powerup-art';
import type { AnyAnomaly } from '../../sim/anomalies';
import type { AnyPowerUp } from '../../sim/powerups';

/** What the statistics' facts call the power-ups and anomalies of extensions: the names this build has registered, else the id. */
export const FACT_NAMES: FactNames = {
  powerUp: (id) => powerUpName(id as AnyPowerUp),
  anomaly: (id) => anomalyName(id as AnyAnomaly),
};
