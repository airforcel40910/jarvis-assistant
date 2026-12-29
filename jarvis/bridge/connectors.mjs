/**
 * The accounts Jarvis may look at, through the user's own claude.ai connectors.
 *
 * Reading only, and by name: each tool below was chosen because it changes
 * nothing. A connector or a tool that is not listed does not run, whatever it
 * is called and whatever JARVIS_ALLOW_WRITES says.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const READS = {
  'claude.ai Gmail': ['search_threads', 'get_thread', 'get_message', 'list_labels'],
  'claude.ai Google Calendar': ['list_events', 'search_events', 'get_event', 'list_calendars', 'suggest_time'],
  'claude.ai Google Drive': ['search_files', 'list_recent_files', 'read_file_content', 'get_file_metadata'],
  'claude.ai ClickUp': [
    'clickup_search',
    'clickup_filter_tasks',
    'clickup_get_task',
    'clickup_get_task_comments',
    'clickup_get_list',
    'clickup_get_workspace_hierarchy',
    'clickup_get_document_pages',
    'clickup_list_document_pages',
    'clickup_search_reminders',
  ],
}

const slug = (server) => server.replace(/[^A-Za-z0-9_-]/g, '_')
const PREFIX = 'mcp__claude_ai_'
const ALLOWED = new Set(
  Object.entries(READS).flatMap(([server, tools]) => tools.map((t) => `mcp__${slug(server)}__${t}`)),
)

export const toolName = (server, tool) => `mcp__${slug(server)}__${tool}`
export const ACCOUNTS = [...ALLOWED]

export const isAccountTool = (name) => name.startsWith(PREFIX)
export const mayReadAccount = (name) => ALLOWED.has(name)

/**
 * What to leave out of Claude's sight. An account can carry hundreds of tools
 * he will never be allowed to use, and their descriptions slow every answer.
 * Which ones exist is only known once connected, so each session's findings
 * are kept for the next.
 */
const FILE = join(homedir(), '.jarvis', 'connectors.json')

export function hidden() {
  try {
    const { servers, tools } = JSON.parse(readFileSync(FILE, 'utf8'))
    const text = (list) => (Array.isArray(list) ? list.filter((x) => typeof x === 'string') : [])
    return { servers: text(servers).filter((s) => !(s in READS)), tools: text(tools).filter((t) => !ALLOWED.has(t)) }
  } catch {
    return { servers: [], tools: [] }
  }
}

/** Learn from a session's opening message. Returns the servers new to us. */
export function learn({ mcp_servers = [], tools = [] }) {
  const known = hidden()
  const extra = mcp_servers.map((s) => s.name).filter((n) => n.startsWith('claude.ai ') && !(n in READS))
  const fresh = extra.filter((n) => !known.servers.includes(n))
  const mine = Object.keys(READS).map((s) => `mcp__${slug(s)}__`)
  const unused = tools.filter((t) => mine.some((m) => t.startsWith(m)) && !ALLOWED.has(t))
  if (fresh.length || unused.some((t) => !known.tools.includes(t))) {
    try {
      mkdirSync(dirname(FILE), { recursive: true })
      const all = (a, b) => [...new Set([...a, ...b])].sort()
      writeFileSync(FILE, JSON.stringify({ servers: all(known.servers, extra), tools: all(known.tools, unused) }, null, 1))
    } catch (err) {
      console.warn('[jarvis] could not remember the connectors:', err.message)
    }
  }
  return fresh
}
