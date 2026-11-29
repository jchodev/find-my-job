// An error whose message is safe and useful to show to the person.
export class UserError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
