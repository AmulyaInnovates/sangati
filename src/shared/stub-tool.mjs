// Declaring a tool we have not built.
//
// A stub is not an empty promise dressed up as a feature. It declares its scope,
// its input schema and the source it would need, and when called it says
// NOT_IMPLEMENTED, what is blocking it, and what it would do. The registry
// returns it before any approval theatre, so a stub can never look like it acted.

export function stubTool({ name, title, scope, status = 'ours', description, input = {}, blockedOn, plannedSource, wouldDo }) {
  return {
    name, title, scope, status, built: 'stub',
    description: `${description} Not built.`,
    source: 'none yet (stub)',
    blockedOn, plannedSource, wouldDo,
    input,
  };
}
