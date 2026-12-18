import { z } from 'zod'

// Keep the public catalogue in sync with the renderer via its exhaustive Record type.
export const extensionIconNames = [
  'activity', 'alarm-clock', 'archive', 'audio-lines', 'bell', 'book', 'book-image', 'book-marked', 'book-open',
  'bookmark', 'bot', 'box', 'braces', 'brain', 'brush', 'bug', 'calculator', 'calendar', 'calendar-days',
  'camera', 'cat', 'chart-column', 'chart-pie', 'check', 'check-square', 'circle-help', 'clapperboard',
  'clipboard-list', 'clock', 'cloud', 'cloud-sun', 'code-xml', 'coffee', 'compass', 'contact', 'cpu', 'database',
  'dice-5', 'download', 'eraser', 'external-link', 'eye', 'file-code-2', 'file-text', 'files', 'film', 'flag',
  'flower-2', 'folder', 'folder-open', 'folders', 'gamepad-2', 'git-branch', 'globe', 'graduation-cap', 'hammer',
  'hard-drive', 'headphones', 'heart', 'history', 'home', 'image', 'images', 'inbox', 'key-round', 'languages',
  'layout-dashboard', 'leaf', 'library', 'lightbulb', 'link', 'list-todo', 'lock', 'mail', 'map', 'map-pin',
  'message-circle', 'message-square', 'messages-square', 'mic', 'monitor', 'moon', 'music', 'network',
  'newspaper', 'notebook-pen', 'notebook-text', 'package', 'palette', 'panels-top-left', 'paw-print', 'pen-tool',
  'pencil', 'phone', 'play', 'plus', 'presentation', 'printer', 'puzzle', 'radio', 'receipt', 'refresh-cw',
  'repeat', 'rocket', 'save', 'search', 'send', 'server', 'settings', 'shield', 'shopping-bag',
  'shopping-basket', 'shopping-cart', 'sliders-horizontal', 'smartphone', 'sparkles', 'star', 'sticky-note',
  'sun', 'table-2', 'tags', 'terminal', 'timer', 'trash-2', 'trophy', 'upload', 'user', 'users', 'video',
  'wallet', 'wand-sparkles', 'workflow', 'wrench', 'zap',
] as const
export type ExtensionIconName = typeof extensionIconNames[number]
const builtins = new Set(extensionIconNames.map(name => 'lucide:' + name))
export const extensionIconSchema = z.string().max(256).refine(value => builtins.has(value) ||
  (/^[^/\\:\x00-\x1f][^\\:\x00-\x1f]*\.(svg|png)$/i.test(value)
    && value.split('/').every(part => part && part !== '.' && part !== '..')),
  'Expected a supported lucide:name or package-relative SVG/PNG icon')

// Colons are forbidden in document paths, so icons cannot alias HTML resources.
export const extensionIconKey = (path: string) => ':icon:' + path
