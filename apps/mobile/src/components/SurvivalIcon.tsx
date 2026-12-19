import { Image } from 'expo-image';
const icons = new Map<string, number>([
  ['便利商店商品', require('../../assets/feedback/cs-icon-convenience-store_64.png')],
  ['冰品', require('../../assets/feedback/cs-icon-ice-desserts_64.png')],
  ['動物', require('../../assets/feedback/cs-icon-animals_64.png')],
  ['台灣小吃', require('../../assets/feedback/cs-icon-taiwan-snacks_64.png')],
  ['台灣景點', require('../../assets/feedback/cs-icon-taiwan-sights_64.png')],
  ['夜市美食', require('../../assets/feedback/cs-icon-night-market-food_64.png')],
  ['恐龍', require('../../assets/feedback/cs-icon-dinosaurs_64.png')],
  ['捷運站', require('../../assets/feedback/cs-icon-mrt-stations_64.png')],
  ['早餐', require('../../assets/feedback/cs-icon-breakfast_64.png')],
  ['昆蟲', require('../../assets/feedback/cs-icon-insects_64.png')],
  ['樹木', require('../../assets/feedback/cs-icon-trees_64.png')],
  ['水果', require('../../assets/feedback/cs-icon-fruits_64.png')],
  ['海洋生物', require('../../assets/feedback/cs-icon-sea-life_64.png')],
  ['火鍋料', require('../../assets/feedback/cs-icon-hotpot_64.png')],
  ['甜點', require('../../assets/feedback/cs-icon-desserts_64.png')],
  ['花卉', require('../../assets/feedback/cs-icon-flowers_64.png')],
  ['蔬菜', require('../../assets/feedback/cs-icon-vegetables_64.png')],
  ['飲料', require('../../assets/feedback/cs-icon-drinks_64.png')],
  ['鳥類', require('../../assets/feedback/cs-icon-birds_64.png')],
]);
export function SurvivalIcon({ name }: { name: string }) {
  return (
    <Image
      accessible={false}
      style={{ width: 32, height: 32, alignSelf: 'center' }}
      source={icons.get(name) ?? require('../../assets/feedback/cs-icon-default_64.png')}
    />
  );
}
