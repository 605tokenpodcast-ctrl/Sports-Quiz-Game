/**
 * The question modes. Each has its own bank of questions, its own Finals and its own
 * leaderboards, and a game only ever deals from one of them.
 */
export type GameTopic = 'NFL' | 'POP' | 'CLASSIC';

export interface TopicInfo {
  id: GameTopic;
  /** On the mode picker. */
  label: string;
  emoji: string;
  /** Under the label on the picker. */
  blurb: string;
  /** On the stream screen, the recap card and the show notes. */
  title: string;
  /** Where its questions are, next to the page. */
  bank: string;
  /** In a link (?mode=pop). */
  slug: string;
}

export const TOPICS: Record<GameTopic, TopicInfo> = {
  NFL: {id: 'NFL', label: 'Football', emoji: '🏈', blurb: 'NFL history to this week', title: 'NFL Trivia', bank: 'questions/nfl.json', slug: 'nfl'},
  POP: {id: 'POP', label: 'Pop Culture', emoji: '🎬', blurb: "The 1980s to today", title: 'Pop Culture Trivia', bank: 'questions/pop.json', slug: 'pop'},
  CLASSIC: {id: 'CLASSIC', label: 'Classic', emoji: '🧠', blurb: 'Jeopardy-style, any subject', title: 'Classic Trivia', bank: 'questions/classic.json', slug: 'classic'},
};
export const TOPIC_LIST: TopicInfo[] = [TOPICS.NFL, TOPICS.POP, TOPICS.CLASSIC];

/** Any text that names a mode ("POP", "pop"), or football for everything else (games and links from before there were modes). */
export const topicFrom = (text: unknown): GameTopic => TOPIC_LIST.find((t) => t.id === text || t.slug === text)?.id ?? 'NFL';

/** The mode a question or category belongs to, by its id. The hand-written modes put their name in front; everything else is football (or the host's own column). */
export const topicOfId = (id: string): GameTopic => (/^(final_|c:)?popg?_/.test(id) ? 'POP' : /^(final_|c:)?classicg?_/.test(id) ? 'CLASSIC' : 'NFL');

/** What it says under the two AI players' names. */
const AI_TITLES: Record<GameTopic, {coach: string; analyst: string}> = {
  NFL: {coach: 'Gridiron Tactician', analyst: 'Analytics Guru'},
  POP: {coach: 'VHS Collector', analyst: 'Binge Watcher'},
  CLASSIC: {coach: 'Walking Almanac', analyst: 'Fact Checker'},
};
export const aiTitle = (who: 'coach' | 'analyst', topic: GameTopic): string => AI_TITLES[topic][who];
