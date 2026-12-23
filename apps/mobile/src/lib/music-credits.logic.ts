/** The licensed soundtrack. CC BY 4.0 asks for the title, the author, the licence and a note of changes. */
export const MUSIC_AUTHOR = 'Kevin MacLeod (incompetech.com)';
export const MUSIC_LICENSE = {
  label: 'Creative Commons: By Attribution 4.0',
  url: 'https://creativecommons.org/licenses/by/4.0/',
};
export const MUSIC_SOURCE_URL = 'https://incompetech.com/';

export const MUSIC_CREDITS = [
  { id: 'bgm_lobby', scene: '大廳', title: 'Feelin Good' },
  { id: 'bgm_stage', scene: '對戰', title: 'Hustle' },
  { id: 'bgm_final', scene: '加倍題', title: 'Professor Umlaut' },
  { id: 'bgm_solo', scene: '單人挑戰', title: 'Kool Kats' },
  { id: 'bgm_friends', scene: '好友房', title: 'Music to Delight' },
  { id: 'bgm_results', scene: '結算', title: 'Happy Alley' },
] as const;
