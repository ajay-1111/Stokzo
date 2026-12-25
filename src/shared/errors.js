/** A problem worth telling the person about. Anything else is treated as a fault and its details stay in the log. */
export class AppError extends Error {
  /** status is the HTTP status, code is a short fixed name for programs, message is for people. */
  constructor(status, code, message, extra) { super(message); Object.assign(this, { status, code, extra }); }
}
/** Stop here with a message for the person. */
export const fail = (code, message, status = 400, extra) => { throw new AppError(status, code, message, extra); };
