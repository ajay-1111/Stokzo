import { config } from './Config.js';
/** Money is always whole pence, so nothing is ever lost to rounding. */
export class Money {
  /** Pence as text, such as £4.50. */
  static show(p) { return `${p < 0 ? '-' : ''}${config.app.currencySign}${(Math.abs(p) / 100).toFixed(2)}`; }
}
export const gbp = Money.show;
