/**
 * Research workbench design tokens.
 * Token flow (three layers): host tokens -> local semantic aliases -> component styles.
 * 设计令牌三段式：宿主令牌 -> 本地语义别名 -> 组件样式。
 * Neutral surfaces, readable hierarchy, restrained accents, and accessible status colors.
 * The same component system supports light and dark host themes.
 */

export const RDW_THEME_CSS = `
.rdw-shell{
  --rdw-bg:#f3f5f7;
  --rdw-panel:#ffffff;
  --rdw-panel-2:#f8f9fb;
  --rdw-panel-3:#eef1f4;
  --rdw-sunken:color-mix(in srgb,var(--rdw-text) 4%,var(--rdw-panel));
  --rdw-sunken-2:color-mix(in srgb,var(--rdw-text) 7%,var(--rdw-panel));
  --rdw-hover:rgba(30,43,56,.05);

  /* —— 文字层级 —— */
  --rdw-text:#1e2933;
  --rdw-text-2:#4b5865;
  --rdw-text-3:#667380;
  --rdw-text-4:#87929d;
  --rdw-on-brand:#ffffff;

  /* —— 边界 —— */
  --rdw-line:rgba(30,43,56,.075);
  --rdw-line-2:rgba(30,43,56,.11);
  --rdw-line-3:rgba(30,43,56,.17);

  /* —— brand and semantic action colors —— */
  --rdw-brand:#304960;
  --rdw-brand-hover:#263d50;
  --rdw-brand-gradient:linear-gradient(135deg,#405b73 0%,#506f8d 100%);
  --rdw-accent:var(--rdw-sys-blue);
  --rdw-accent-dark:#3e5e7b;
  --rdw-danger:#aa5a5a;
  --rdw-warn:#967249;
  --rdw-ok:#4e7965;
  --rdw-idle:#74808b;

  /* Restrained semantic tints keep status color informative, not decorative. */
  --rdw-accent-soft:color-mix(in srgb,var(--rdw-accent) 11%,transparent);
  --rdw-danger-soft:color-mix(in srgb,var(--rdw-danger) 10%,transparent);
  --rdw-warn-soft:color-mix(in srgb,var(--rdw-warn) 10%,transparent);
  --rdw-ok-soft:color-mix(in srgb,var(--rdw-ok) 10%,transparent);

  /* —— research status colors —— */
  --rdw-st-draft:#74808b;
  --rdw-st-provisional:#967249;
  --rdw-st-accepted:#4e7965;
  --rdw-st-rejected:#aa5a5a;
  --rdw-st-superseded:#786b8b;
  --rdw-st-blocked:#a96947;

  --rdw-st-draft-soft:color-mix(in srgb,var(--rdw-st-draft) 10%,transparent);
  --rdw-st-provisional-soft:color-mix(in srgb,var(--rdw-st-provisional) 10%,transparent);
  --rdw-st-accepted-soft:color-mix(in srgb,var(--rdw-st-accepted) 10%,transparent);
  --rdw-st-rejected-soft:color-mix(in srgb,var(--rdw-st-rejected) 9%,transparent);
  --rdw-st-superseded-soft:color-mix(in srgb,var(--rdw-st-superseded) 10%,transparent);
  --rdw-st-blocked-soft:color-mix(in srgb,var(--rdw-st-blocked) 10%,transparent);

  /* —— 项目流程主线科研管线色 —— */
  --rdw-bone:color-mix(in srgb,var(--rdw-text) 24%,transparent);
  --rdw-bone-strong:color-mix(in srgb,var(--rdw-text) 44%,transparent);
  --rdw-spine:var(--rdw-accent);
  --rdw-spine-glow:color-mix(in srgb,var(--rdw-accent) 22%,transparent);
  --rdw-spine-soft:color-mix(in srgb,var(--rdw-accent) 14%,transparent);
  --rdw-plate:color-mix(in srgb,var(--rdw-accent) 8%,var(--rdw-panel));
  --rdw-plate-line:color-mix(in srgb,var(--rdw-accent) 28%,transparent);

  /* —— compact, consistent corner and shadow scale —— */
  --rdw-r-xs:4px;
  --rdw-r-sm:6px;
  --rdw-r-md:8px;
  --rdw-r-lg:10px;
  --rdw-r-pill:999px;

  /* —— restrained depth; borders carry most of the hierarchy —— */
  --rdw-shadow-1:0 1px 2px rgba(15,23,42,.04);
  --rdw-shadow-2:0 4px 10px rgba(15,23,42,.07);
  --rdw-shadow-3:0 12px 24px rgba(15,23,42,.12);

  /* —— 缓动与动效 —— */
  --rdw-ease:cubic-bezier(.22,.61,.36,1);
  --rdw-dur:.2s;

  /* —— 字体 —— */
  --rdw-font:var(--dsw-font-family,-apple-system,BlinkMacSystemFont,'SF Pro Text','SF Pro Display','Helvetica Neue','Segoe UI Variable Text','Segoe UI','PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif);
  --rdw-font-mono:var(--ds-font-family-code,'SF Mono',SFMono-Regular,ui-monospace,Menlo,Monaco,Consolas,'Liberation Mono',monospace);

  /* ═══════════════════════════════════════════════════════════════════════
   * Interface hierarchy
   *   1. Keep secondary text readable; use weight and contrast for hierarchy.
   *   2. Reserve color for actions and research status, not decoration.
   *   3. Use solid surfaces, thin dividers, and compact 5/8/10/12px corners.
   *   4. Apply the same component structure to light and dark host themes.
   * ═══════════════════════════════════════════════════════════════════════ */

  /* —— quiet semantic palette (light) —— */
  --rdw-sys-blue:#4e7091;
  --rdw-sys-green:#4e7965;
  --rdw-sys-orange:#967249;
  --rdw-sys-red:#aa5a5a;
  --rdw-sys-gray:#74808b;

  /* —— neutral, opaque surfaces —— */
  --rdw-organic-bg:#f3f5f7;
  --rdw-organic-surface:#ffffff;
  --rdw-organic-raised:#ffffff;
  --rdw-organic-input:#ffffff;
  --rdw-organic-hover:rgba(37,51,66,.055);
  --rdw-organic-strip:#f8f9fb;
  --rdw-glass:#f8f9fb;
  --rdw-glass-strong:#ffffff;

  /* —— legible text hierarchy —— */
  --rdw-organic-ink:#1e2933;
  --rdw-organic-ink-2:rgba(30,41,51,.78);
  --rdw-organic-ink-3:rgba(30,41,51,.58);
  --rdw-organic-ink-4:rgba(30,41,51,.40);

  /* —— quiet neutral fills —— */
  --rdw-fill-quat:rgba(37,51,66,.035);
  --rdw-fill-tert:rgba(37,51,66,.065);
  --rdw-fill-sec:rgba(37,51,66,.10);

  /* —— semantic aliases retained for existing components —— */
  --rdw-sage:var(--rdw-sys-blue);
  --rdw-sage-hover:#3e5e7b;
  --rdw-sage-tint:#9aafc2;
  --rdw-tan:var(--rdw-sys-orange);
  --rdw-tan-ink:#805f3c;
  --rdw-mist:#eef1f4;
  --rdw-teal:#648795;
  --rdw-teal-ink:#42616e;
  --rdw-soil:var(--rdw-sys-blue);
  --rdw-warm-line:rgba(30,43,56,.105);
  --rdw-warm-line-2:rgba(30,43,56,.062);

  /* —— compact corner scale —— */
  --rdw-r-blob:8px;
  --rdw-r-blob-lg:10px;
  --rdw-r-pebble:6px;
  --rdw-r-pebble-sm:4px;
  --rdw-r-dot:50%;
  --rdw-r-bubble-ai:6px;
  --rdw-r-bubble-user:6px;

  /* —— depth is subtle; alignment and dividers do the work —— */
  --rdw-shadow-organic-1:0 1px 2px rgba(25,39,53,.035);
  --rdw-shadow-organic-2:0 4px 12px rgba(25,39,53,.06);
  --rdw-shadow-organic-3:0 12px 28px rgba(25,39,53,.10);

  /* The center workspace reads first; side panes remain visually quiet. */
  --rdw-side-surface:#f1f4f6;
  --rdw-side-line:rgba(30,43,56,.065);
  --rdw-focus-surface:#ffffff;
  --rdw-focus-line:rgba(30,43,56,.11);
  --rdw-focus-shadow:0 1px 3px rgba(25,39,53,.055);

  /* Status colors are reserved for meaning, never used as decoration. */
  --rdw-st-draft:#74808b;
  --rdw-st-provisional:#967249;
  --rdw-st-accepted:#4e7965;
  --rdw-st-rejected:#aa5a5a;
  --rdw-st-superseded:#786b8b;
  --rdw-st-blocked:#a96947;
  --rdw-st-draft-mute:color-mix(in srgb,var(--rdw-st-draft) 16%,var(--rdw-organic-bg));
  --rdw-st-provisional-mute:color-mix(in srgb,var(--rdw-st-provisional) 16%,var(--rdw-organic-bg));
  --rdw-st-accepted-mute:color-mix(in srgb,var(--rdw-st-accepted) 16%,var(--rdw-organic-bg));
  --rdw-st-rejected-mute:color-mix(in srgb,var(--rdw-st-rejected) 16%,var(--rdw-organic-bg));
  --rdw-st-superseded-mute:color-mix(in srgb,var(--rdw-st-superseded) 16%,var(--rdw-organic-bg));
  --rdw-st-blocked-mute:color-mix(in srgb,var(--rdw-st-blocked) 16%,var(--rdw-organic-bg));

  --rdw-organic-grain:none;
}

/* Dark theme: layered graphite surfaces with quiet semantic accents. */
body[data-ds-dark-theme] .rdw-shell{
  --rdw-bg:#151a1f;
  --rdw-panel:#1c232a;
  --rdw-panel-2:#202830;
  --rdw-panel-3:#252e37;
  --rdw-sunken:color-mix(in srgb,var(--rdw-text) 5%,var(--rdw-panel));
  --rdw-sunken-2:color-mix(in srgb,var(--rdw-text) 8%,var(--rdw-panel));
  --rdw-hover:rgba(222,231,239,.06);
  --rdw-line:rgba(222,231,239,.085);
  --rdw-line-2:rgba(222,231,239,.125);
  --rdw-line-3:rgba(222,231,239,.18);
  --rdw-text:#edf1f5;
  --rdw-text-2:#d2dae2;
  --rdw-text-3:#aab5c0;
  --rdw-text-4:#83909c;
  --rdw-on-brand:#ffffff;
  --rdw-brand:#304b62;
  --rdw-brand-hover:#3b5b74;
  --rdw-brand-gradient:none;
  --rdw-accent:#87a8c4;
  --rdw-accent-dark:#a0bad0;
  --rdw-danger:#d47a78;
  --rdw-warn:#d0a36b;
  --rdw-ok:#7eb096;
  --rdw-idle:#8995a1;
  --rdw-st-draft:#aab5c0;
  --rdw-st-provisional:#d0a36b;
  --rdw-st-accepted:#7eb096;
  --rdw-st-rejected:#d47a78;
  --rdw-st-superseded:#aa9bc3;
  --rdw-st-blocked:#cf916b;
  --rdw-shadow-1:0 1px 2px rgba(0,0,0,.18);
  --rdw-shadow-2:0 4px 12px rgba(0,0,0,.24);
  --rdw-shadow-3:0 12px 28px rgba(0,0,0,.32);

  --rdw-sys-blue:#87a8c4;
  --rdw-sys-green:#7eb096;
  --rdw-sys-orange:#d0a36b;
  --rdw-sys-red:#d47a78;
  --rdw-sys-gray:#aab5c0;

  --rdw-organic-bg:#151a1f;
  --rdw-organic-surface:#1c232a;
  --rdw-organic-raised:#242d36;
  --rdw-organic-input:#1c232a;
  --rdw-organic-hover:rgba(222,231,239,.06);
  --rdw-organic-strip:#181f26;
  --rdw-glass:#181f26;
  --rdw-glass-strong:#1c232a;

  --rdw-organic-ink:#edf1f5;
  --rdw-organic-ink-2:rgba(225,232,239,.80);
  --rdw-organic-ink-3:rgba(205,215,225,.62);
  --rdw-organic-ink-4:rgba(190,202,214,.44);

  --rdw-fill-quat:rgba(222,231,239,.04);
  --rdw-fill-tert:rgba(222,231,239,.075);
  --rdw-fill-sec:rgba(222,231,239,.12);

  --rdw-sage:var(--rdw-sys-blue);
  --rdw-sage-hover:#a0bad0;
  --rdw-sage-tint:#93acc2;
  --rdw-tan:var(--rdw-sys-orange);
  --rdw-tan-ink:#dfbd91;
  --rdw-mist:#252e37;
  --rdw-teal:#88a9b4;
  --rdw-teal-ink:#abc4cc;
  --rdw-soil:var(--rdw-sys-blue);
  --rdw-warm-line:rgba(222,231,239,.13);
  --rdw-warm-line-2:rgba(222,231,239,.075);

  --rdw-r-blob:8px;
  --rdw-r-blob-lg:10px;
  --rdw-r-pebble:6px;
  --rdw-r-pebble-sm:4px;
  --rdw-r-bubble-ai:6px;
  --rdw-r-bubble-user:6px;

  --rdw-shadow-organic-1:0 1px 2px rgba(0,0,0,.18);
  --rdw-shadow-organic-2:0 4px 12px rgba(0,0,0,.24);
  --rdw-shadow-organic-3:0 12px 28px rgba(0,0,0,.32);

  --rdw-side-surface:#181f26;
  --rdw-side-line:rgba(222,231,239,.07);
  --rdw-focus-surface:#1c232a;
  --rdw-focus-line:rgba(222,231,239,.12);
  --rdw-focus-shadow:0 1px 3px rgba(0,0,0,.20);
  --rdw-st-draft-mute:color-mix(in srgb,var(--rdw-st-draft) 18%,var(--rdw-side-surface));
  --rdw-st-provisional-mute:color-mix(in srgb,var(--rdw-st-provisional) 18%,var(--rdw-side-surface));
  --rdw-st-accepted-mute:color-mix(in srgb,var(--rdw-st-accepted) 18%,var(--rdw-side-surface));
  --rdw-st-rejected-mute:color-mix(in srgb,var(--rdw-st-rejected) 18%,var(--rdw-side-surface));
  --rdw-st-superseded-mute:color-mix(in srgb,var(--rdw-st-superseded) 18%,var(--rdw-side-surface));
  --rdw-st-blocked-mute:color-mix(in srgb,var(--rdw-st-blocked) 18%,var(--rdw-side-surface));
  --rdw-organic-grain:none;
}
`

/**
 * 组件样式片段（内联样式用；全部只引用 var(--rdw-*)，不出现裸色值）。
 */
export const RDW_TOKENS = {
  /** 通用面板（卡片/区块）。 */
  panel: {
    border: '1px solid var(--rdw-line-2)',
    borderRadius: 'var(--rdw-r-md)',
    background: 'var(--rdw-panel)',
    boxShadow: 'var(--rdw-shadow-1)',
  },
  /** 凹陷区块（提示框/引用块）。 */
  sunken: {
    border: '1px solid var(--rdw-line)',
    borderRadius: 'var(--rdw-r-sm)',
    background: 'var(--rdw-sunken)',
  },
  /** 分组标题（11.5px / 600 / 字距 / 三级字色）。 */
  sectionTitle: {
    margin: '0',
    fontSize: 12.5,
    fontWeight: 600,
    letterSpacing: '.01em',
    color: 'var(--rdw-text)',
  },
  /** 分组小标题（弱化）。 */
  groupTitle: {
    fontSize: 11,
    fontWeight: 600,
    letterSpacing: '.05em',
    textTransform: 'uppercase',
    color: 'var(--rdw-text-3)',
  },
  /** 数字列等宽对齐。 */
  num: {
    fontVariantNumeric: 'tabular-nums',
  },
  /** 焦点环（3px 同色软底，不使用 outline）。 */
  focusRing: '0 0 0 3px var(--rdw-accent-soft)',
}

/**
 * 语义色 → tone 映射。
 * tone 贯穿徽章 / 进度条 / 圆点 / 时间轴圆点 / 图表切片，全链路一致。
 */
export const RDW_TONE = {
  idle: { color: 'var(--rdw-st-draft)', bg: 'var(--rdw-st-draft-soft)' },
  info: { color: 'var(--rdw-accent)', bg: 'var(--rdw-accent-soft)' },
  warn: { color: 'var(--rdw-warn)', bg: 'var(--rdw-warn-soft)' },
  ok: { color: 'var(--rdw-ok)', bg: 'var(--rdw-ok-soft)' },
  danger: { color: 'var(--rdw-danger)', bg: 'var(--rdw-danger-soft)' },
  draft: { color: 'var(--rdw-st-draft)', bg: 'var(--rdw-st-draft-soft)' },
  provisional: { color: 'var(--rdw-st-provisional)', bg: 'var(--rdw-st-provisional-soft)' },
  accepted: { color: 'var(--rdw-st-accepted)', bg: 'var(--rdw-st-accepted-soft)' },
  rejected: { color: 'var(--rdw-st-rejected)', bg: 'var(--rdw-st-rejected-soft)' },
  superseded: { color: 'var(--rdw-st-superseded)', bg: 'var(--rdw-st-superseded-soft)' },
  blocked: { color: 'var(--rdw-st-blocked)', bg: 'var(--rdw-st-blocked-soft)' },
}

/**
 * tone → 徽章样式（胶囊 + 5px 圆点，形状参与语义）。
 * @param {string} tone tone 名（见 RDW_TONE）
 */
export function toneBadgeStyle(tone) {
  const theme = RDW_TONE[tone] || RDW_TONE.idle
  return {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
    height: 21,
    padding: '0 8px',
    borderRadius: 'var(--rdw-r-pebble-sm)',
    border: '1px solid color-mix(in srgb,' + theme.color + ' 26%,transparent)',
    background: theme.bg,
    color: theme.color,
    fontSize: 11,
    fontWeight: 600,
    lineHeight: '18px',
    whiteSpace: 'normal',
    overflowWrap: 'anywhere',
  }
}

/** tone → 状态圆点样式（圆点=状态）。 */
export function toneDotStyle(tone, size) {
  const theme = RDW_TONE[tone] || RDW_TONE.idle
  const px = typeof size === 'number' && size > 0 ? size : 7
  return {
    width: px,
    height: px,
    borderRadius: 'var(--rdw-r-pill)',
    background: theme.color,
    flex: '0 0 auto',
    display: 'inline-block',
  }
}

/**
 * 空状态：虚线边框 + 圆形图标槽 + 标题 + 提示 + 可选操作。
 * 做法来自 dsh-content-workbench：空状态必须给出明确的下一步动作。
 */
export function emptyStateStyle() {
  return {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
    padding: '44px 20px',
    border: '1px dashed var(--rdw-line-3)',
    borderRadius: 'var(--rdw-r-md)',
    background: 'var(--rdw-sunken)',
    color: 'var(--rdw-text-3)',
    textAlign: 'center',
  }
}

/** 空状态图标槽（42px 圆形）。 */
export function emptyIconStyle() {
  return {
    display: 'grid',
    placeItems: 'center',
    width: 42,
    height: 42,
    borderRadius: 'var(--rdw-r-pill)',
    background: 'var(--rdw-panel)',
    border: '1px solid var(--rdw-line)',
    color: 'var(--rdw-text-3)',
    fontSize: 18,
    lineHeight: 1,
  }
}

/** 空状态标题。 */
export function emptyTitleStyle() {
  return {
    fontSize: 13.5,
    fontWeight: 600,
    color: 'var(--rdw-text)',
    lineHeight: 1.5,
  }
}

/** 空状态提示正文。 */
export function emptyBodyStyle() {
  return {
    fontSize: 11.5,
    lineHeight: 1.75,
    color: 'var(--rdw-text-3)',
    maxWidth: '52ch',
  }
}

/**
 * 骨架屏：透明度脉冲（不用位移，位移在 flex 栅格里会抖）。
 * 配合 prefers-reduced-motion 已在 SHELL_CSS 里降级。
 */
export function skeletonStyle(height, width) {
  return {
    height: typeof height === 'number' ? height : 10,
    width: typeof width === 'string' ? width : '100%',
    borderRadius: 'var(--rdw-r-pill)',
    background: 'var(--rdw-sunken-2)',
    animation: 'rdw-pulse 1.4s ease-in-out infinite',
  }
}

/** 骨架屏关键帧。 */
export const RDW_SKELETON_CSS = `
@keyframes rdw-pulse{0%,100%{opacity:1}50%{opacity:.5}}
`

/* =========================================================================== *
 * v3.9 主题预设（Theme Presets）
 *
 * 设计要点：
 *   1. 只覆盖「配色」不覆盖「结构」——圆角/字号/间距保持同一套，避免主题之间
 *      版式跳动；换主题 = 换色相、明度基调与强调色。
 *   2. 全部通过 `[data-rdw-theme="<id>"]` 挂在 `.rdw-shell` 上，
 *      所以内联浮层、SVG（都在 shell 内部）自动跟随。
 *   3. 每个主题都同时给出浅色与深色版本（深色用 body[data-ds-dark-theme] 前缀），
 *      保证用户在系统深色模式下切主题不会「一半亮一半暗」。
 *   4. 强调色语义（--rdw-sage 主色 / --rdw-tan 次强调）不变，只换具体色相，
 *      这样所有「主支=sage、分支状态=语义色」的既有语义继续成立。
 * =========================================================================== */

/**
 * 主题清单（顺序即菜单顺序）。
 * swatch 用于菜单里的三色预览点：主色 / 次强调 / 底色。
 */
export const RDW_THEME_PRESETS = [
  {
    id: 'apple',
    name: '简约蓝灰',
    hint: '中性灰白底色与克制蓝色强调（默认）',
    swatch: ['#4e7091', '#967249', '#f3f5f7'],
  },
  {
    id: 'sage',
    name: '鼠尾草',
    hint: '低饱和绿灰，长时间阅读最省眼',
    swatch: ['#66826b', '#967249', '#f3f5f7'],
  },
  {
    id: 'ink',
    name: '墨蓝学术',
    hint: '低饱和石板蓝，适合长时间阅读',
    swatch: ['#506987', '#967249', '#f3f5f7'],
  },
  {
    id: 'plum',
    name: '梅子暮色',
    hint: '柔和紫灰强调，保持中性工作台表面',
    swatch: ['#7c6b88', '#967249', '#f3f5f7'],
  },
  {
    id: 'sand',
    name: '沙岩暖调',
    hint: '克制的暖灰强调与中性表面',
    swatch: ['#937858', '#66826b', '#f3f5f7'],
  },
  {
    id: 'slate',
    name: '冷岩灰',
    hint: '中性石板灰蓝，弱化色彩干扰',
    swatch: ['#65798c', '#967249', '#f3f5f7'],
  },
]

/** 主题 id 合法集合，用于持久化时校验（防手改配置写进未知值）。 */
export const RDW_THEME_IDS = RDW_THEME_PRESETS.map((item) => item.id)

/**
 * 主题覆盖 CSS。默认主题（apple）不在这里重复定义——它就用上面 `.rdw-shell`
 * 的原生 Apple 令牌，避免两处维护同一份值。
 *
 * 每个主题只定义「会随主题变化的那些令牌」，其余（圆角、字体、动效、阴影）
 * 继承默认值。
 */
export const RDW_THEME_PRESET_CSS = `
/* ── 鼠尾草 sage：低饱和绿灰 ───────────────────────────────────────── */
.rdw-shell[data-rdw-theme="sage"]{
  --rdw-sys-blue:#5b8064;--rdw-sys-green:#5f9e6b;--rdw-sys-orange:#b98a2c;
  --rdw-organic-bg:#eef1ea;--rdw-organic-surface:#fbfcf9;--rdw-organic-raised:#ffffff;
  --rdw-organic-input:#fbfcf9;--rdw-organic-hover:rgba(91,128,100,.10);
  --rdw-organic-strip:rgba(243,246,240,.80);--rdw-glass:rgba(240,244,237,.82);
  --rdw-glass-strong:rgba(252,253,250,.90);
  --rdw-organic-ink:#22301f;--rdw-organic-ink-2:rgba(45,58,42,.72);
  --rdw-organic-ink-3:rgba(45,58,42,.50);--rdw-organic-ink-4:rgba(45,58,42,.32);
  --rdw-sage:#5b8064;--rdw-sage-hover:#4a6b52;--rdw-sage-tint:#8fb99a;
  --rdw-tan:#b98a2c;--rdw-tan-ink:#8a6415;
  --rdw-warm-line:rgba(45,58,42,.12);--rdw-warm-line-2:rgba(45,58,42,.07);
  --rdw-accent:#5b8064;--rdw-bg:#eef1ea;--rdw-panel:#fbfcf9;--rdw-panel-2:#f3f6f0;--rdw-panel-3:#e8ede4;
  --rdw-text:#22301f;--rdw-text-2:#41503c;--rdw-text-3:#5f6f59;--rdw-text-4:#8a9784;
  --rdw-line:rgba(45,58,42,.08);--rdw-line-2:rgba(45,58,42,.13);--rdw-line-3:rgba(45,58,42,.20);
}
body[data-ds-dark-theme] .rdw-shell[data-rdw-theme="sage"]{
  --rdw-organic-bg:#0f1511;--rdw-organic-surface:#182019;--rdw-organic-raised:#222c23;
  --rdw-organic-input:#182019;--rdw-organic-hover:rgba(140,180,150,.16);
  --rdw-organic-strip:rgba(24,32,25,.82);--rdw-glass:rgba(22,30,23,.84);
  --rdw-glass-strong:rgba(34,44,35,.92);
  --rdw-organic-ink:#e8efe6;--rdw-organic-ink-2:rgba(220,232,216,.72);
  --rdw-organic-ink-3:rgba(220,232,216,.50);--rdw-organic-ink-4:rgba(220,232,216,.30);
  --rdw-sage:#8fb99a;--rdw-sage-hover:#a7cbb1;--rdw-sage-tint:#b9d8c1;
  --rdw-tan:#e0b455;--rdw-tan-ink:#f0cd82;
  --rdw-warm-line:rgba(180,200,175,.14);--rdw-warm-line-2:rgba(180,200,175,.09);
  --rdw-accent:#8fb99a;--rdw-bg:#0f1511;--rdw-panel:#182019;--rdw-panel-2:#1d2620;--rdw-panel-3:#222c23;
  --rdw-text:#e8efe6;--rdw-text-2:#c3d0bd;--rdw-text-3:#94a68d;--rdw-text-4:#6d7d67;
}

/* ── 墨蓝学术 ink：深墨蓝 + 砖红 ───────────────────────────────────── */
.rdw-shell[data-rdw-theme="ink"]{
  --rdw-sys-blue:#2f4b7c;--rdw-sys-green:#3f7a6a;--rdw-sys-orange:#b5643a;
  --rdw-organic-bg:#eef1f6;--rdw-organic-surface:#ffffff;--rdw-organic-raised:#ffffff;
  --rdw-organic-input:#ffffff;--rdw-organic-hover:rgba(47,75,124,.08);
  --rdw-organic-strip:rgba(246,248,252,.80);--rdw-glass:rgba(242,245,250,.82);
  --rdw-glass-strong:rgba(255,255,255,.90);
  --rdw-organic-ink:#1a2233;--rdw-organic-ink-2:rgba(30,42,64,.74);
  --rdw-organic-ink-3:rgba(30,42,64,.50);--rdw-organic-ink-4:rgba(30,42,64,.32);
  --rdw-sage:#2f4b7c;--rdw-sage-hover:#263d66;--rdw-sage-tint:#6f8cbd;
  --rdw-tan:#b5643a;--rdw-tan-ink:#8d4a2a;
  --rdw-warm-line:rgba(30,42,64,.11);--rdw-warm-line-2:rgba(30,42,64,.06);
  --rdw-accent:#2f4b7c;--rdw-bg:#eef1f6;--rdw-panel:#ffffff;--rdw-panel-2:#f6f8fb;--rdw-panel-3:#eaeef5;
  --rdw-text:#1a2233;--rdw-text-2:#38465f;--rdw-text-3:#5c6b85;--rdw-text-4:#8b97ad;
  --rdw-line:rgba(30,42,64,.08);--rdw-line-2:rgba(30,42,64,.13);--rdw-line-3:rgba(30,42,64,.20);
}
body[data-ds-dark-theme] .rdw-shell[data-rdw-theme="ink"]{
  --rdw-organic-bg:#0c1017;--rdw-organic-surface:#151b26;--rdw-organic-raised:#1d2634;
  --rdw-organic-input:#151b26;--rdw-organic-hover:rgba(110,140,190,.16);
  --rdw-organic-strip:rgba(21,27,38,.84);--rdw-glass:rgba(19,25,34,.86);
  --rdw-glass-strong:rgba(29,38,52,.92);
  --rdw-organic-ink:#e6ebf5;--rdw-organic-ink-2:rgba(220,230,245,.72);
  --rdw-organic-ink-3:rgba(220,230,245,.50);--rdw-organic-ink-4:rgba(220,230,245,.30);
  --rdw-sage:#7f9dd4;--rdw-sage-hover:#9bb4e2;--rdw-sage-tint:#b3c7ea;
  --rdw-tan:#d68a5f;--rdw-tan-ink:#eaa887;
  --rdw-warm-line:rgba(150,175,215,.14);--rdw-warm-line-2:rgba(150,175,215,.09);
  --rdw-accent:#7f9dd4;--rdw-bg:#0c1017;--rdw-panel:#151b26;--rdw-panel-2:#1a212d;--rdw-panel-3:#1d2634;
  --rdw-text:#e6ebf5;--rdw-text-2:#bcc8dc;--rdw-text-3:#8d9bb2;--rdw-text-4:#66748c;
}

/* ── 梅子暮色 plum：紫灰 ───────────────────────────────────────────── */
.rdw-shell[data-rdw-theme="plum"]{
  --rdw-sys-blue:#7c5cbf;--rdw-sys-green:#5d8f7a;--rdw-sys-orange:#c76b8a;
  --rdw-organic-bg:#f2eff6;--rdw-organic-surface:#fdfcfe;--rdw-organic-raised:#ffffff;
  --rdw-organic-input:#fdfcfe;--rdw-organic-hover:rgba(124,92,191,.09);
  --rdw-organic-strip:rgba(248,246,251,.80);--rdw-glass:rgba(246,243,250,.82);
  --rdw-glass-strong:rgba(254,253,254,.90);
  --rdw-organic-ink:#241c33;--rdw-organic-ink-2:rgba(48,38,66,.72);
  --rdw-organic-ink-3:rgba(48,38,66,.50);--rdw-organic-ink-4:rgba(48,38,66,.32);
  --rdw-sage:#7c5cbf;--rdw-sage-hover:#684ba6;--rdw-sage-tint:#ab8fdc;
  --rdw-tan:#c76b8a;--rdw-tan-ink:#9d4d69;
  --rdw-warm-line:rgba(48,38,66,.11);--rdw-warm-line-2:rgba(48,38,66,.06);
  --rdw-accent:#7c5cbf;--rdw-bg:#f2eff6;--rdw-panel:#fdfcfe;--rdw-panel-2:#f8f6fb;--rdw-panel-3:#efeaf6;
  --rdw-text:#241c33;--rdw-text-2:#463a5c;--rdw-text-3:#6a5c84;--rdw-text-4:#968bab;
  --rdw-line:rgba(48,38,66,.08);--rdw-line-2:rgba(48,38,66,.13);--rdw-line-3:rgba(48,38,66,.20);
}
body[data-ds-dark-theme] .rdw-shell[data-rdw-theme="plum"]{
  --rdw-organic-bg:#12101a;--rdw-organic-surface:#1b1826;--rdw-organic-raised:#262133;
  --rdw-organic-input:#1b1826;--rdw-organic-hover:rgba(170,140,225,.16);
  --rdw-organic-strip:rgba(27,24,38,.84);--rdw-glass:rgba(25,22,34,.86);
  --rdw-glass-strong:rgba(38,33,51,.92);
  --rdw-organic-ink:#eee9f5;--rdw-organic-ink-2:rgba(232,225,245,.72);
  --rdw-organic-ink-3:rgba(232,225,245,.50);--rdw-organic-ink-4:rgba(232,225,245,.30);
  --rdw-sage:#ab8fdc;--rdw-sage-hover:#c0a9e8;--rdw-sage-tint:#d2c0f0;
  --rdw-tan:#e091ae;--rdw-tan-ink:#f0b2c6;
  --rdw-warm-line:rgba(190,170,225,.14);--rdw-warm-line-2:rgba(190,170,225,.09);
  --rdw-accent:#ab8fdc;--rdw-bg:#12101a;--rdw-panel:#1b1826;--rdw-panel-2:#211d2d;--rdw-panel-3:#262133;
  --rdw-text:#eee9f5;--rdw-text-2:#cbc2db;--rdw-text-3:#a296b5;--rdw-text-4:#7a6e8c;
}

/* ── 沙岩暖调 sand：暖沙 + 陶土 ────────────────────────────────────── */
.rdw-shell[data-rdw-theme="sand"]{
  --rdw-sys-blue:#a8752f;--rdw-sys-green:#7f8f5e;--rdw-sys-orange:#b5633c;
  --rdw-organic-bg:#f5f1e9;--rdw-organic-surface:#fdfbf7;--rdw-organic-raised:#fffefb;
  --rdw-organic-input:#fdfbf7;--rdw-organic-hover:rgba(168,117,47,.09);
  --rdw-organic-strip:rgba(250,246,239,.80);--rdw-glass:rgba(248,244,236,.82);
  --rdw-glass-strong:rgba(255,254,251,.90);
  --rdw-organic-ink:#33291c;--rdw-organic-ink-2:rgba(62,50,36,.74);
  --rdw-organic-ink-3:rgba(62,50,36,.50);--rdw-organic-ink-4:rgba(62,50,36,.32);
  --rdw-sage:#a8752f;--rdw-sage-hover:#8d611f;--rdw-sage-tint:#d0a86a;
  --rdw-tan:#7f8f5e;--rdw-tan-ink:#5f6c43;
  --rdw-warm-line:rgba(62,50,36,.12);--rdw-warm-line-2:rgba(62,50,36,.07);
  --rdw-accent:#a8752f;--rdw-bg:#f5f1e9;--rdw-panel:#fdfbf7;--rdw-panel-2:#faf6ef;--rdw-panel-3:#f2ece1;
  --rdw-text:#33291c;--rdw-text-2:#54452f;--rdw-text-3:#7a694f;--rdw-text-4:#a3967d;
  --rdw-line:rgba(62,50,36,.09);--rdw-line-2:rgba(62,50,36,.14);--rdw-line-3:rgba(62,50,36,.21);
}
body[data-ds-dark-theme] .rdw-shell[data-rdw-theme="sand"]{
  --rdw-organic-bg:#15120d;--rdw-organic-surface:#1e1a14;--rdw-organic-raised:#292419;
  --rdw-organic-input:#1e1a14;--rdw-organic-hover:rgba(200,165,105,.16);
  --rdw-organic-strip:rgba(30,26,20,.84);--rdw-glass:rgba(28,24,19,.86);
  --rdw-glass-strong:rgba(41,36,25,.92);
  --rdw-organic-ink:#f0e9dc;--rdw-organic-ink-2:rgba(236,226,208,.72);
  --rdw-organic-ink-3:rgba(236,226,208,.50);--rdw-organic-ink-4:rgba(236,226,208,.30);
  --rdw-sage:#d0a86a;--rdw-sage-hover:#dfbf8b;--rdw-sage-tint:#e9d2ab;
  --rdw-tan:#a8b884;--rdw-tan-ink:#c2cfa6;
  --rdw-warm-line:rgba(210,185,145,.14);--rdw-warm-line-2:rgba(210,185,145,.09);
  --rdw-accent:#d0a86a;--rdw-bg:#15120d;--rdw-panel:#1e1a14;--rdw-panel-2:#231f18;--rdw-panel-3:#292419;
  --rdw-text:#f0e9dc;--rdw-text-2:#cfc2ae;--rdw-text-3:#a2957f;--rdw-text-4:#7c7160;
}

/* ── 冷岩灰 slate：中性无彩 ────────────────────────────────────────── */
.rdw-shell[data-rdw-theme="slate"]{
  --rdw-sys-blue:#4a5568;--rdw-sys-green:#5f8a72;--rdw-sys-orange:#8b7355;
  --rdw-organic-bg:#eff1f3;--rdw-organic-surface:#ffffff;--rdw-organic-raised:#ffffff;
  --rdw-organic-input:#ffffff;--rdw-organic-hover:rgba(74,85,104,.08);
  --rdw-organic-strip:rgba(247,248,250,.80);--rdw-glass:rgba(243,245,247,.82);
  --rdw-glass-strong:rgba(255,255,255,.90);
  --rdw-organic-ink:#1c2229;--rdw-organic-ink-2:rgba(35,44,54,.72);
  --rdw-organic-ink-3:rgba(35,44,54,.50);--rdw-organic-ink-4:rgba(35,44,54,.32);
  --rdw-sage:#4a5568;--rdw-sage-hover:#3b4556;--rdw-sage-tint:#8593a8;
  --rdw-tan:#8b7355;--rdw-tan-ink:#69543b;
  --rdw-warm-line:rgba(35,44,54,.11);--rdw-warm-line-2:rgba(35,44,54,.06);
  --rdw-accent:#4a5568;--rdw-bg:#eff1f3;--rdw-panel:#ffffff;--rdw-panel-2:#f7f8fa;--rdw-panel-3:#eceff2;
  --rdw-text:#1c2229;--rdw-text-2:#39424e;--rdw-text-3:#5d6876;--rdw-text-4:#8c96a4;
  --rdw-line:rgba(35,44,54,.08);--rdw-line-2:rgba(35,44,54,.13);--rdw-line-3:rgba(35,44,54,.20);
}
body[data-ds-dark-theme] .rdw-shell[data-rdw-theme="slate"]{
  --rdw-organic-bg:#0e1116;--rdw-organic-surface:#161a20;--rdw-organic-raised:#20252c;
  --rdw-organic-input:#161a20;--rdw-organic-hover:rgba(140,155,175,.16);
  --rdw-organic-strip:rgba(22,26,32,.84);--rdw-glass:rgba(20,24,29,.86);
  --rdw-glass-strong:rgba(32,37,44,.92);
  --rdw-organic-ink:#e9edf2;--rdw-organic-ink-2:rgba(222,229,238,.72);
  --rdw-organic-ink-3:rgba(222,229,238,.50);--rdw-organic-ink-4:rgba(222,229,238,.30);
  --rdw-sage:#8593a8;--rdw-sage-hover:#9dabc0;--rdw-sage-tint:#b0bdcd;
  --rdw-tan:#b39b78;--rdw-tan-ink:#cbb595;
  --rdw-warm-line:rgba(170,180,195,.14);--rdw-warm-line-2:rgba(170,180,195,.09);
  --rdw-accent:#8593a8;--rdw-bg:#0e1116;--rdw-panel:#161a20;--rdw-panel-2:#1b1f26;--rdw-panel-3:#20252c;
  --rdw-text:#e9edf2;--rdw-text-2:#c0c9d4;--rdw-text-3:#939dab;--rdw-text-4:#6d7683;
  --rdw-line:rgba(35,44,54,.08);--rdw-line-2:rgba(35,44,54,.13);--rdw-line-3:rgba(35,44,54,.20);
}

/* Shared neutral surfaces keep every preset in the same visual system. */
.rdw-shell[data-rdw-theme]{
  --rdw-bg:#f3f5f7;--rdw-panel:#ffffff;--rdw-panel-2:#f8f9fb;--rdw-panel-3:#eef1f4;
  --rdw-text:#1e2933;--rdw-text-2:#4b5865;--rdw-text-3:#667380;--rdw-text-4:#87929d;
  --rdw-line:rgba(30,43,56,.075);--rdw-line-2:rgba(30,43,56,.11);--rdw-line-3:rgba(30,43,56,.17);
  --rdw-organic-bg:#f3f5f7;--rdw-organic-surface:#ffffff;--rdw-organic-raised:#ffffff;--rdw-organic-input:#ffffff;
  --rdw-organic-hover:rgba(37,51,66,.055);--rdw-organic-strip:#f8f9fb;--rdw-glass:#f8f9fb;--rdw-glass-strong:#ffffff;
  --rdw-organic-ink:#1e2933;--rdw-organic-ink-2:rgba(30,41,51,.78);--rdw-organic-ink-3:rgba(30,41,51,.58);--rdw-organic-ink-4:rgba(30,41,51,.40);
  --rdw-fill-quat:rgba(37,51,66,.035);--rdw-fill-tert:rgba(37,51,66,.065);--rdw-fill-sec:rgba(37,51,66,.10);
  --rdw-warm-line:rgba(30,43,56,.105);--rdw-warm-line-2:rgba(30,43,56,.062);
  --rdw-side-surface:#f1f4f6;--rdw-side-line:rgba(30,43,56,.065);--rdw-focus-surface:#ffffff;--rdw-focus-line:rgba(30,43,56,.11);
  --rdw-focus-shadow:0 1px 3px rgba(25,39,53,.055);
  --rdw-sys-green:#4e7965;--rdw-sys-orange:#967249;--rdw-sys-red:#aa5a5a;--rdw-sys-gray:#74808b;
  --rdw-tan:#967249;--rdw-tan-ink:#805f3c;--rdw-teal:#648795;--rdw-teal-ink:#42616e;
  --rdw-st-draft:#74808b;--rdw-st-provisional:#967249;--rdw-st-accepted:#4e7965;--rdw-st-rejected:#aa5a5a;--rdw-st-superseded:#786b8b;--rdw-st-blocked:#a96947;
  --rdw-organic-grain:none;
}
body[data-ds-dark-theme] .rdw-shell[data-rdw-theme]{
  --rdw-bg:#151a1f;--rdw-panel:#1c232a;--rdw-panel-2:#202830;--rdw-panel-3:#252e37;
  --rdw-text:#edf1f5;--rdw-text-2:#d2dae2;--rdw-text-3:#aab5c0;--rdw-text-4:#83909c;
  --rdw-line:rgba(222,231,239,.085);--rdw-line-2:rgba(222,231,239,.125);--rdw-line-3:rgba(222,231,239,.18);
  --rdw-organic-bg:#151a1f;--rdw-organic-surface:#1c232a;--rdw-organic-raised:#242d36;--rdw-organic-input:#1c232a;
  --rdw-organic-hover:rgba(222,231,239,.06);--rdw-organic-strip:#181f26;--rdw-glass:#181f26;--rdw-glass-strong:#1c232a;
  --rdw-organic-ink:#edf1f5;--rdw-organic-ink-2:rgba(225,232,239,.80);--rdw-organic-ink-3:rgba(205,215,225,.62);--rdw-organic-ink-4:rgba(190,202,214,.44);
  --rdw-fill-quat:rgba(222,231,239,.04);--rdw-fill-tert:rgba(222,231,239,.075);--rdw-fill-sec:rgba(222,231,239,.12);
  --rdw-warm-line:rgba(222,231,239,.13);--rdw-warm-line-2:rgba(222,231,239,.075);
  --rdw-side-surface:#181f26;--rdw-side-line:rgba(222,231,239,.07);--rdw-focus-surface:#1c232a;--rdw-focus-line:rgba(222,231,239,.12);
  --rdw-focus-shadow:0 1px 3px rgba(0,0,0,.20);
  --rdw-sys-green:#7eb096;--rdw-sys-orange:#d0a36b;--rdw-sys-red:#d47a78;--rdw-sys-gray:#aab5c0;
  --rdw-tan:#d0a36b;--rdw-tan-ink:#dfbd91;--rdw-teal:#88a9b4;--rdw-teal-ink:#abc4cc;
  --rdw-st-draft:#aab5c0;--rdw-st-provisional:#d0a36b;--rdw-st-accepted:#7eb096;--rdw-st-rejected:#d47a78;--rdw-st-superseded:#aa9bc3;--rdw-st-blocked:#cf916b;
}
.rdw-shell[data-rdw-theme="apple"]{--rdw-sys-blue:#4e7091;--rdw-sage:#4e7091;--rdw-sage-hover:#3e5e7b;--rdw-sage-tint:#9aafc2;--rdw-accent:#4e7091;--rdw-accent-dark:#3e5e7b}
.rdw-shell[data-rdw-theme="sage"]{--rdw-sys-blue:#66826b;--rdw-sage:#66826b;--rdw-sage-hover:#526b56;--rdw-sage-tint:#a0b4a3;--rdw-accent:#66826b;--rdw-accent-dark:#526b56}
.rdw-shell[data-rdw-theme="ink"]{--rdw-sys-blue:#506987;--rdw-sage:#506987;--rdw-sage-hover:#3f556d;--rdw-sage-tint:#9baebf;--rdw-accent:#506987;--rdw-accent-dark:#3f556d}
.rdw-shell[data-rdw-theme="plum"]{--rdw-sys-blue:#7c6b88;--rdw-sage:#7c6b88;--rdw-sage-hover:#66566f;--rdw-sage-tint:#b0a2b9;--rdw-accent:#7c6b88;--rdw-accent-dark:#66566f}
.rdw-shell[data-rdw-theme="sand"]{--rdw-sys-blue:#937858;--rdw-sage:#937858;--rdw-sage-hover:#796344;--rdw-sage-tint:#bdae9b;--rdw-accent:#937858;--rdw-accent-dark:#796344}
.rdw-shell[data-rdw-theme="slate"]{--rdw-sys-blue:#65798c;--rdw-sage:#65798c;--rdw-sage-hover:#506475;--rdw-sage-tint:#a8b4c0;--rdw-accent:#65798c;--rdw-accent-dark:#506475}
body[data-ds-dark-theme] .rdw-shell[data-rdw-theme="apple"]{--rdw-sys-blue:#54738c;--rdw-sage:#54738c;--rdw-sage-hover:#66849c;--rdw-sage-tint:#9aafc2;--rdw-accent:#54738c;--rdw-accent-dark:#66849c}
body[data-ds-dark-theme] .rdw-shell[data-rdw-theme="sage"]{--rdw-sys-blue:#5c795f;--rdw-sage:#5c795f;--rdw-sage-hover:#6e896f;--rdw-sage-tint:#a0b4a3;--rdw-accent:#5c795f;--rdw-accent-dark:#6e896f}
body[data-ds-dark-theme] .rdw-shell[data-rdw-theme="ink"]{--rdw-sys-blue:#4f6882;--rdw-sage:#4f6882;--rdw-sage-hover:#617b94;--rdw-sage-tint:#9baebf;--rdw-accent:#4f6882;--rdw-accent-dark:#617b94}
body[data-ds-dark-theme] .rdw-shell[data-rdw-theme="plum"]{--rdw-sys-blue:#6e5f79;--rdw-sage:#6e5f79;--rdw-sage-hover:#81718d;--rdw-sage-tint:#b0a2b9;--rdw-accent:#6e5f79;--rdw-accent-dark:#81718d}
body[data-ds-dark-theme] .rdw-shell[data-rdw-theme="sand"]{--rdw-sys-blue:#806a4e;--rdw-sage:#806a4e;--rdw-sage-hover:#927b5e;--rdw-sage-tint:#bdae9b;--rdw-accent:#806a4e;--rdw-accent-dark:#927b5e}
body[data-ds-dark-theme] .rdw-shell[data-rdw-theme="slate"]{--rdw-sys-blue:#566a7d;--rdw-sage:#566a7d;--rdw-sage-hover:#687c90;--rdw-sage-tint:#a8b4c0;--rdw-accent:#566a7d;--rdw-accent-dark:#687c90}
`
