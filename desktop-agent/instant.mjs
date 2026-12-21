import { axControls } from './commands.mjs';

const REPEAT_MS = 15_000;
const SCROLL = { fraction: 0.42, min: 160, max: 760 };
const PAGE = { fraction: 0.8, min: 320, max: 1200 };
const repeat = /^(?:再来一次|继续|再滚|再滚一点|再多一点|再来一点|again|more|a little more)$/;
const normalizeLabel = text => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

export function createInstantMatcher({ platform = process.platform } = {}) {
  const mac = platform === 'darwin';
  const mod = mac ? 'cmd' : 'ctrl';
  // Match whole utterances only. A second clause must go to the planner.
  // Both native helpers take positive wheel Y for up. Quartz and Windows
  // have opposite signs for horizontal wheel events.
  const scrolls = [
    [/^(?:[往向]下滚动?|下滑|scroll down)$/, 0, -1, SCROLL, '已向下滚动', 'Scrolled down'],
    [/^(?:[往向]上滚动?|上滑|scroll up)$/, 0, 1, SCROLL, '已向上滚动', 'Scrolled up'],
    [/^(?:[往向]左滚动?|scroll left)$/, mac ? 1 : -1, 0, SCROLL, '已向左滚动', 'Scrolled left'],
    [/^(?:[往向]右滚动?|scroll right)$/, mac ? -1 : 1, 0, SCROLL, '已向右滚动', 'Scrolled right'],
    [/^(?:下一页|[往向]下翻页|翻页|page down)$/, 0, -1, PAGE, '已向下翻页', 'Paged down'],
    [/^(?:上一页|[往向]上翻页|page up)$/, 0, 1, PAGE, '已向上翻页', 'Paged up'],
  ];
  const shortcuts = [
    [/^(?:下一个标签页?|切标签|next tab)$/, mac ? 'cmd+alt+right' : 'ctrl+tab', '已切到下一个标签页', 'Switched to next tab'],
    [/^(?:上一个标签页?|prev(?:ious)? tab)$/, mac ? 'cmd+alt+left' : 'ctrl+shift+tab', '已切到上一个标签页', 'Switched to previous tab'],
    [/^(?:放大|zoom in)$/, mod + '+=', '已放大', 'Zoomed in'],
    [/^(?:缩小|zoom out)$/, mod + '+-', '已缩小', 'Zoomed out'],
    [/^(?:重置缩放|reset zoom)$/, mod + '+0', '已重置缩放', 'Reset zoom'],
    [/^(?:按?回车|(?:press )?enter)$/, 'enter', '已按回车', 'Pressed Enter'],
    [/^(?:空格|暂停|播放|space)$/, 'space', '已按空格', 'Pressed Space'],
    [/^(?:复制|copy)$/, mod + '+c', '已复制', 'Copied'],
    [/^(?:粘贴|paste)$/, mod + '+v', '已粘贴', 'Pasted'],
    [/^(?:撤销|undo)$/, mod + '+z', '已撤销', 'Undid last action'],
    [/^(?:全选|select all)$/, mod + '+a', '已全选', 'Selected all'],
    [/^(?:刷新|refresh)$/, mod + '+r', '已刷新', 'Refreshed'],
    [/^(?:返回|后退|back)$/, mac ? 'cmd+[' : 'alt+left', '已返回', 'Went back'],
    [/^(?:前进|forward)$/, mac ? 'cmd+]' : 'alt+right', '已前进', 'Went forward'],
  ];
  let last = null;

  function resolve(utterance, now) {
    if (typeof utterance !== 'string' || utterance.length > 40) return null;
    const text = utterance.trim().toLowerCase().replace(/[。.!！]+$/, '').trimEnd().replace(/\s+/g, ' ');
    if (repeat.test(text)) {
      if (!last || now < last.at || now - last.at >= REPEAT_MS) return null;
      const { action } = last;
      return action.kind === 'scroll' && /一点|little/.test(text)
        ? { ...action, fraction: action.fraction * 0.45 } : action;
    }
    const small = text.replace(/(?:\s*一点| a little)$/, '');
    for (const [pattern, x, y, step, zh, en] of scrolls) {
      if (pattern.test(small)) return { kind: 'scroll', x, y, step, fraction: small === text ? step.fraction : 0.2, zh, en };
    }
    for (const [pattern, chord, zh, en] of shortcuts) {
      if (pattern.test(text)) return { kind: 'press', chord, zh, en };
    }
    const click = /^(?:点一下\s*|点击\s*|click\s+)(.+)$/.exec(text);
    if (click) return { kind: 'click', target: normalizeLabel(click[1]) };
    return null;
  }

  function match(utterance, { cursor, displaySize, now = Date.now(), axTree, frame } = {}) {
    const action = resolve(utterance, now);
    if (!action) return null;
    const { kind, chord, zh, en } = action;
    let command;
    if (kind === 'click') {
      // Never repeat a snapshot ID or guess among similar/duplicate names.
      const matches = axControls(axTree, frame).filter(el =>
        /^(?:AX|UIA)?(?:button|link|hyperlink)$/i.test(el.role) && normalizeLabel(el.label) === action.target);
      if (matches.length !== 1) return null;
      last = null;
      const { id, label } = matches[0];
      return { kind, control: matches[0], label: /^click/i.test(utterance.trim()) ? 'Clicked ' + label : '已点击' + label,
        commands: [{ op: 'bg_click', elementId: id, raw: 'bg_click #' + id }] };
    }
    if (kind === 'scroll') {
      const { x, y } = cursor || {};
      const height = displaySize?.height;
      if (![x, y, height].every(Number.isFinite) || height <= 0) return null;
      const { min, max } = action.step;
      const step = Math.min(max, Math.max(min, Math.round(height * action.fraction)));
      const dx = action.x * step, dy = action.y * step;
      command = { op: 'scroll', x, y, dx, dy, raw: `scroll ${x} ${y} ${dx} ${dy}` };
    } else {
      command = { op: 'press', keys: chord.split('+'), raw: 'press ' + chord };
    }
    last = { action, at: now };
    return { kind, label: /[a-z]/i.test(utterance) ? en : zh, commands: [command] };
  }

  // Classify without changing repeat memory or querying the native cursor.
  return { match, kindOf: (text, now = Date.now()) => resolve(text, now)?.kind, clear: () => { last = null; } };
}
