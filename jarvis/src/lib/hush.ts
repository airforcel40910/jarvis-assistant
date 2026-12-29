/**
 * Told to stop, and nothing more: be quiet, drop it, and say nothing back.
 *
 * It used to go to Claude like any other request, who answered it aloud. "Stop
 * the music" and "stop, open Spotify instead" are requests, so they are not this.
 * Nor is "stop the task", which may be one in the background: Claude knows which.
 */
const NAME = "(?:jarvis|jarvys|jervis|javis|jarviss|travis|jarv)"
const PADDING = new RegExp(`\\b(?:${NAME}|hey|please|sir|now|right now|just|ok|okay|no|oh|can you|could you|will you|would you|i said|thanks|thank you|for a (?:second|minute|moment)|a (?:second|minute|moment))\\b`, 'g')
const STOP =
  /^(?:(?:stop|cancel|abort|halt|drop|leave|forget|end|quit)(?: (?:it|that|this|there|everything|all of (?:it|that|this)|(?:the|this|that|your) (?:reply|answer|response)|talking|speaking|working|replying|answering|(?:doing |working on )(?:it|that|this)|what you're doing|what you are doing))?|stopped|stop stop|wait|hold on|hang on|pause|enough|that's enough|that is enough|quiet|be quiet|shush|hush|shut up|never ?mind|shut it)$/

export function isStop(text: string): boolean {
  const parts = text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .split(/[.!?,;:–—]+/)
    .map((s) => s.replace(/[^a-z' ]+/g, ' ').replace(PADDING, ' ').replace(/\s+/g, ' ').trim())
    // "Stop stop stop", with nothing between them.
    .map((s) => s.replace(/^(?:stop )+(?=stop)/, ''))
    .filter(Boolean)
  return parts.length > 0 && parts.every((s) => STOP.test(s)) && !parts.every((s) => /^(?:leave|drop|end|forget|quit)$/.test(s))
}
