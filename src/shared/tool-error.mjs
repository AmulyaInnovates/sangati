// The error a tool throws when the caller's arguments or the book say no.
//
// It lives here, on its own, so a module that only needs to throw one does not
// have to import the registry. The registry imports the connectors, the
// connectors import the upstream client, and the upstream client used to import
// the registry for this class alone: that closed a loop in which a vertical's
// tools could be evaluated before its store had finished, and the only symptom
// was a ReferenceError about a constant that plainly exists.
export class ToolError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.code = code;
    this.extra = extra;
  }
}
