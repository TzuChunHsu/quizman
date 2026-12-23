/**
 * The covers that ship with the app, from the topic covers and stage paintings in the art folder. A topic shows the
 * cover set in the CMS; until it has one it shows the picture here for its name, or its category's.
 */
import { topicCoverName, type TopicCoverName } from './topic-display';

const art: Record<TopicCoverName, number> = {
  animals: require('../../assets/topics/animals.webp') as number,
  arena: require('../../assets/topics/arena.webp') as number,
  arts: require('../../assets/topics/arts.webp') as number,
  books: require('../../assets/topics/books.webp') as number,
  brands: require('../../assets/topics/brands.webp') as number,
  constellation: require('../../assets/topics/constellation.webp') as number,
  'daily-life': require('../../assets/topics/daily-life.webp') as number,
  entertainment: require('../../assets/topics/entertainment.webp') as number,
  geography: require('../../assets/topics/geography.webp') as number,
  history: require('../../assets/topics/history.webp') as number,
  language: require('../../assets/topics/language.webp') as number,
  meadow: require('../../assets/topics/meadow.webp') as number,
  music: require('../../assets/topics/music.webp') as number,
  'neon-alley': require('../../assets/topics/neon-alley.webp') as number,
  'night-market': require('../../assets/topics/night-market.webp') as number,
  'old-street': require('../../assets/topics/old-street.webp') as number,
  peaks: require('../../assets/topics/peaks.webp') as number,
  science: require('../../assets/topics/science.webp') as number,
  seaside: require('../../assets/topics/seaside.webp') as number,
  skyline: require('../../assets/topics/skyline.webp') as number,
  sports: require('../../assets/topics/sports.webp') as number,
  'star-lane': require('../../assets/topics/star-lane.webp') as number,
  sunrise: require('../../assets/topics/sunrise.webp') as number,
  'taiwan-food': require('../../assets/topics/taiwan-food.webp') as number,
  'tea-hills': require('../../assets/topics/tea-hills.webp') as number,
  technology: require('../../assets/topics/technology.webp') as number,
  temple: require('../../assets/topics/temple.webp') as number,
  trivia: require('../../assets/topics/trivia.webp') as number,
};

export const topicCover = (topic: { name: string; category?: string | null }): number => art[topicCoverName(topic)];
