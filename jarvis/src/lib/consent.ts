/**
 * Was that a yes?
 *
 * Only a clear one counts. "Yes, but make it three o'clock" is not permission
 * to send what is on the screen, and neither is silence.
 */
const NAME = /\b(?:jarvis|jarvys|jervis|javis|jarviss)\b/g
const SOFT = /\b(?:please|sir|thanks|thank you|now|that's|that is|it is|absolutely|definitely|of course|fine|good|great|perfect)\b/g

const YES =
  /^(?:(?:yes|yeah|yep|yup|aye|sure|ok|okay|certainly|correct|confirmed|confirm|affirmative|approved)\s*)*(?:(?:you may|please do|do|do it|do that|(?:you can )?go ahead|go for it|go on|send|send it|post it|submit it|save it|press it|book it|delete it|proceed|carry on|make it so)\s*)*$/
/** "Yes, open the image": a yes, and the same thing named again. Only plain things
 *  may follow, so "yes, open it and reply" or "yes, send it to Mark" is not one.
 *  "Go ahead and send it" is a yes without the word. */
const THING = '(?:it|that|this|them|those|these|one|ones|image|images|photo|photos|picture|pictures|video|videos|link|links|document|documents|file|files|pdf|attachment|attachments|page|website|prompt|message|messages|email|reply|chat|chats|group|tab|tabs)'
const NAMED = new RegExp(
  `^(?:(?:(?:yes|yeah|yep|yup|sure|ok|okay|certainly)\\s*)+(?:(?:you can|you may|go ahead and|do)\\s+)?|(?:(?:you can|you may)\\s+)?go ahead and\\s+)(?:open|open up|show|show me|view|play|press|click|send|delete|close|save|do|post|submit)(?:\\s+(?:the|that|this|those|these|my|all|of|first|last))*(?:\\s+${THING}){1,2}$`,
)
const NO =
  /^(?:no|nope|nah|don't|do not|stop|cancel|wait|hold on|hang on|never mind|nevermind|not yet|leave it|forget it|negative|scrap that)\b/

export function consent(text: string): 'yes' | 'no' | 'unclear' {
  const t = text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(NAME, ' ')
    .replace(/[^a-z' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (NO.test(t)) return 'no'
  const bare = t.replace(SOFT, ' ').replace(/\s+/g, ' ').trim()
  if (!t) return 'unclear'
  // Only politeness: "perfect, thank you" is praise, "of course" is a yes.
  if (!bare) return /\b(?:absolutely|definitely|of course)\b/.test(t) ? 'yes' : 'unclear'
  return YES.test(bare) || NAMED.test(bare) ? 'yes' : 'unclear'
}
