/** The service's own message, without Electron's "Error invoking remote method '…': Error: " wrapper. */
export const cleanError = (err) =>
  String(err?.message || err).replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, "");
