// Loaded into a test server with --import: its time jumps when the test says so, and the
// timer that removes minis runs all the time. Nothing of this is in the server itself.
let ahead = Number(process.env.CLOCK_AHEAD) || 0 // for a script that has to agree with a server already ahead
const now = Date.now.bind(Date), every = globalThis.setInterval
Date.now = () => now() + ahead
globalThis.setInterval = ((f: () => void, ms?: number, ...rest: []) => every(f, ms === 60_000 ? 50 : ms, ...rest)) as typeof setInterval
process.on("message", (m: { ahead: number }) => { ahead += m.ahead; process.send!({ ahead }) })
process.channel?.unref()
