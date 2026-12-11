/**
 * 我的 (NEW-UI-03): player card, record (stats, achievements, milestones, collection). Settings and account actions
 * open from the gear (app/settings.tsx); the nickname is edited on its own page (app/profile-edit.tsx).
 */
import { useRouter } from 'expo-router';
import { Chalk, Chalkboard, ProgressBar } from '../../src/components/campus';
import { PlayerRecord } from '../../src/components/PlayerRecord';
import { Button, Row, Screen } from '../../src/components/ui';
import { xpFraction } from '../../src/lib/campus.logic';
import { useDisplay } from '../../src/state/display';
import { useSession } from '../../src/state/session';

export default function Profile() {
  const router = useRouter();
  const me = useSession((x) => x.me);
  const labels = useDisplay((x) => x.display.ui.answerModeLabels);
  return (
    <Screen edges={[]}>
      {me && (
        <Chalkboard title={me.nickname} subtitle={me.isGuest ? '訪客帳號' : `代號 ${me.publicAlias}`}>
          <Chalk yellow>
            Lv.{me.xp.level}（{me.xp.toNext === null ? 'MAX' : `${me.xp.intoLevel}/${me.xp.toNext} XP`}）
          </Chalk>
          <ProgressBar fraction={xpFraction(me.xp.intoLevel, me.xp.toNext)} label={`經驗值 Lv.${me.xp.level}`} />
          {me.ratings.length === 0 && <Chalk>本季尚無排位紀錄</Chalk>}
          {me.ratings.map((r) => (
            <Chalk key={r.answerMode}>
              {labels[r.answerMode]}排位 {r.rating}・{r.wins} 勝 {r.losses} 敗 {r.draws} 和
            </Chalk>
          ))}
        </Chalkboard>
      )}
      <Row style={{ flexWrap: 'wrap' }}>
        <Button label="編輯個人資料" kind="secondary" onPress={() => router.push('/profile-edit')} />
        <Button label="設定" kind="secondary" onPress={() => router.push('/settings')} />
      </Row>
      {me && <PlayerRecord />}
    </Screen>
  );
}
