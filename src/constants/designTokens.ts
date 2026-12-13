/** Values from Figma's Design System. Adopt these as each screen is reviewed. */
export const Palette = {
  white: '#FFFFFF',
  blue50: '#F0F5FF',
  blue100: '#DCE9FF',
  blue200: '#B9D2FF',
  blue300: '#90B7FF',
  blue400: '#6298FF',
  blue600: '#2060DF',
  blue700: '#1D4BA7',
  blue800: '#113782',
  gray50: '#FAFAFA',
  gray100: '#F2F2F2',
  gray200: '#E5E5E5',
  gray300: '#D4D4D4',
  gray500: '#959595',
  gray700: '#535353',
  gray600: '#727272',
  gray900: '#1F1F1F',
} as const;

export const WeeklyGoalColors = {
  text: Palette.gray900,
  completedCount: Palette.blue600,
  streakIdle: Palette.blue400,
  streakAchieved: Palette.blue600,
  streakIdleBackground: Palette.blue50,
  streakAchievedBackground: Palette.blue100,
  placeholder: '#EDF2FC',
  fill: `linear-gradient(to right, ${Palette.blue400} 0%, ${Palette.blue100} 85.714%)`,
} as const;

export const RecommendationColors = {
  background: Palette.blue50,
  border: Palette.blue100,
  // Figma's Gradiant Blue stroke: blue300 at the upper left, blue100 at the lower right.
  borderGradient: `linear-gradient(117.2deg, ${Palette.blue300} 0%, ${Palette.blue100} 100%)`,
  heading: Palette.blue600,
  title: Palette.gray900,
  innerBackground: Palette.white,
  innerBorder: Palette.blue100,
  noticeText: Palette.gray700,
  metricBackground: Palette.gray50,
  metricBorder: Palette.gray100,
  metricDivider: Palette.gray200,
  metricText: Palette.gray600,
  primary: Palette.blue600,
  primaryPressed: Palette.blue700,
  onPrimary: Palette.white,
} as const;

export const DesignFonts = {
  regular: 'Pretendard-Regular',
  semibold: 'Pretendard-SemiBold',
} as const;
