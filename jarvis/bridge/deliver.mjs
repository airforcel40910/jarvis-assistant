/**
 * Send a result to the bridge and wait until it has actually left.
 *
 * The model runs on this process's only thread. Start the next job straight
 * after process.send and the finished clip sits half-written until that job is
 * done too, so the first sentence arrives as late as the second.
 */
export const deliver = (message) =>
  new Promise((resolve, reject) => process.send(message, (err) => (err ? reject(err) : resolve())))
