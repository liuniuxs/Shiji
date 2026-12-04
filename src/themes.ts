type ThemeColors = readonly [accent: string, secondary: string, base: string, ink: string, highlight: string];

export const themes = {
  classic: { name: '经典紫', colors: ['#5842BF', '#B6A4FF', '#EDE8FC', '#282336', '#F7F6FA'] },
  'ink-blue': { name: '墨蓝', colors: ['#3D578E', '#BFAB68', '#DAD7D0', '#272928', '#BD748F'] },
  cobalt: { name: '钴蓝', colors: ['#2B41A7', '#6283C8', '#CCC776', '#1A3431', '#C7AD24'] },
  sage: { name: '鼠尾草绿', colors: ['#738D60', '#989E53', '#C8DAAD', '#9D471A', '#DEBC31'] },
  slate: { name: '雾灰蓝', colors: ['#5A5F80', '#9BA7B0', '#E0BA7A', '#A7A651', '#FBDC30'] },
  coral: { name: '珊瑚红', colors: ['#F23B3F', '#F2788F', '#F5C2AF', '#F591EA', '#F0C333'] },
  terracotta: { name: '陶土橙', colors: ['#A85835', '#AE8045', '#F1ECCE', '#9EA3B5', '#E9D688'] },
  walnut: { name: '胡桃棕', colors: ['#5C351E', '#A57F5B', '#C5B49B', '#241F1A', '#413A2C'] },
} as const satisfies Record<string, { name: string; colors: ThemeColors }>;

export type ThemeId = keyof typeof themes;
export const themeIds = Object.keys(themes) as ThemeId[];
export const defaultTheme: ThemeId = 'classic';
export const themeArgument = '--shiji-theme=';

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && Object.hasOwn(themes, value);
}
