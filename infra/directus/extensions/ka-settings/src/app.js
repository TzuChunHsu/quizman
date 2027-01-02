import { defineLayout, defineModule, useStores } from '@directus/extensions-sdk';
import { h, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { leaveSettingsList } from './last-list.js';
import { SettingsPage } from './page.js';

// a browser that was left with it before this fix is freed on the next load
leaveSettingsList();

export const modules = [
  defineModule({
    id: 'ka-settings',
    name: '設定總覽',
    icon: 'tune',
    routes: [{ path: '', component: SettingsPage }],
  }),
];

/** 遊戲設定 → 設定總覽 in the content menu is the list of a collection; this layout sends it to the page. */
const Open = {
  setup() {
    const router = useRouter();
    const collections = useStores().useCollectionsStore();
    onMounted(async () => {
      await router.replace('/ka-settings');
      leaveSettingsList(collections.visibleCollections.filter((c) => c.schema).map((c) => c.collection));
    });
    return () => h('div');
  },
};
export const layouts = [
  defineLayout({
    id: 'ka-settings-open',
    name: '設定總覽',
    icon: 'tune',
    component: Open,
    slots: { options: () => null, sidebar: () => null, actions: () => null },
    setup: () => ({}),
  }),
];
