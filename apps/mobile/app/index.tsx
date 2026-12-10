import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect } from 'react';
import { Text } from 'react-native';
import { Banner, Body, Card, Row, Screen, Title } from '../src/components/ui';
import { api, errorText, serverClock } from '../src/lib/api';
import { formatDuration } from '../src/lib/clock.logic';
import { amount, resourceLabel } from '../src/lib/remote-config.logic';
import { useDisplay } from '../src/state/display';
import type { Me } from '../src/lib/types';
import { useSession } from '../src/state/session';
import { colors } from '../src/theme';

interface Home {
  cards: string[];
  announcements: { announcement_id: string; title: string; body: string }[];
  maintenance: boolean;
}

const CARD: Record<string, { title: string; desc: string; href: string }> = {
  classic: { title: '經典闖關', desc: '每 5 題一關，3 條命，越答越難', href: '/classic' },
  topics: { title: '主題測驗', desc: '10 題拿星星，首次通關有獎勵', href: '/topics' },
  ranked: { title: '排位賽', desc: '1 對 1 即時對戰，Elo 積分', href: '/ranked' },
  room: { title: '好友房', desc: '開房邀請朋友一起考', href: '/room' },
  shop: { title: '福利社', desc: '外觀與造型（不影響勝負）', href: '/shop' },
};

export default function HomeScreen() {
  const d = useDisplay((x) => x.display);
  const router = useRouter();
  const setMe = useSession((s) => s.setMe);
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<Me>('/v1/me') });
  const home = useQuery({ queryKey: ['home'], queryFn: () => api<Home>('/v1/home') });
  useEffect(() => {
    if (me.data) setMe(me.data);
  }, [me.data, setMe]);
  const c = me.data?.credits;

  return (
    <Screen>
      {me.error && <Banner kind="error" text={errorText(me.error)} />}
      {home.data?.maintenance && <Banner kind="error" text="系統維護中，部分功能暫停。" />}
      {me.data && (
        <Card onPress={() => router.push('/profile')} label="個人資料">
          <Row style={{ justifyContent: 'space-between' }}>
            <Title>{me.data.nickname}</Title>
            <Text style={{ color: colors.inkMuted }}>Lv.{me.data.xp.level}</Text>
          </Row>
          {me.data.wallet ? (
            <Body>
              {amount(d, 'coins', me.data.wallet.coins)} {d.resources.displayNames.coins}　
              {amount(d, 'gems', me.data.wallet.gems)} {d.resources.displayNames.gems}
            </Body>
          ) : (
            <Body muted>訪客模式：綁定帳號即可開始正式闖關</Body>
          )}
        </Card>
      )}
      {c && (
        <Card onPress={() => router.push('/credits')} label={d.resources.displayNames.play_credit}>
          <Body>
            {resourceLabel(d, 'play_credit')} {c.free}/{c.freeCap}　備用 {c.reserve}/{c.reserveCap}
          </Body>
          {c.nextCreditAt && (
            <Body muted>下一個：{formatDuration(Date.parse(c.nextCreditAt) - serverClock.now())}</Body>
          )}
        </Card>
      )}
      {home.data?.announcements.map((a) => (
        <Card key={a.announcement_id}>
          <Body style={{ fontWeight: '700' }}>{a.title}</Body>
          <Body muted>{a.body}</Body>
        </Card>
      ))}
      {(home.data?.cards ?? ['classic', 'topics', 'ranked', 'room', 'shop']).map((k) => {
        const card = CARD[k];
        if (!card) return null;
        return (
          <Card key={k} onPress={() => router.push(card.href as never)} label={card.title}>
            <Title>{card.title}</Title>
            <Body muted>{card.desc}</Body>
          </Card>
        );
      })}
      <Card onPress={() => router.push('/leaderboard')} label="排行榜">
        <Title>排行榜</Title>
      </Card>
    </Screen>
  );
}
