/**
 * All achievements (NEW-PROF-06): categories, locked / in progress / unlocked, hidden ones masked by the server, and
 * the profile showcase. Only unlocked achievements can be picked; the server checks again (PUT /v1/me/showcase).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Chip, EmptyView, ErrorView, LoadingView, SectionTitle } from '../src/components/campus';
import { Banner, Body, Button, Card, Row, Screen, Title } from '../src/components/ui';
import { api, errorText } from '../src/lib/api';
import {
  categorySummaries,
  inCategory,
  sameOrder,
  showcaseItems,
  STATE_LABEL,
  toggleShowcase,
} from '../src/lib/achievements.logic';
import { RARITY_LABEL, sortAchievements, type AwardsView } from '../src/lib/record.logic';

export default function AchievementsScreen() {
  const qc = useQueryClient();
  const awards = useQuery({ queryKey: ['me', 'achievements'], queryFn: () => api<AwardsView>('/v1/me/achievements') });
  const [category, setCategory] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const saved = awards.data?.showcase ?? [];
  const slots = awards.data?.showcaseSlots ?? 0;

  useEffect(() => {
    if (awards.data?.showcase) setPicked(awards.data.showcase);
  }, [awards.data?.showcase]);

  if (awards.isLoading) return <LoadingView />;
  if (awards.error || !awards.data)
    return <ErrorView text={errorText(awards.error)} onRetry={() => void awards.refetch()} />;
  const list = awards.data.achievements;
  const shown = showcaseItems(list, picked);

  const save = async () => {
    setSaving(true);
    setMsg(null);
    try {
      await api('/v1/me/showcase', { method: 'PUT', body: { awardIds: picked }, replaySafe: true });
      await qc.invalidateQueries({ queryKey: ['me', 'achievements'] });
      setMsg({ kind: 'success', text: '已更新展示的成就。' });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen>
      {msg && <Banner kind={msg.kind} text={msg.text} />}
      {slots > 0 && (
        <Card>
          <SectionTitle right={<Body muted>{`${shown.length}/${slots}`}</Body>}>個人頁展示</SectionTitle>
          {shown.length === 0 ? (
            <Body muted>在下面點已解鎖成就的「展示」，最多 {slots} 個，會照你點的順序出現在個人頁。</Body>
          ) : (
            shown.map((a, i) => (
              <Body key={a.id}>
                {i + 1}. 🏅 {a.title}（{RARITY_LABEL[a.rarity]}）
              </Body>
            ))
          )}
          <Button
            label="儲存展示"
            onPress={() => void save()}
            busy={saving}
            disabled={sameOrder(picked, saved)}
            accessibilityHint="把目前選的成就設為個人頁展示"
          />
        </Card>
      )}

      <Row style={{ flexWrap: 'wrap' }}>
        <Chip
          label={`全部 ${awards.data.unlockedCount}/${awards.data.total}`}
          selected={category === null}
          onPress={() => setCategory(null)}
        />
        {categorySummaries(list).map((c) => (
          <Chip
            key={c.category}
            label={`${c.label} ${c.unlocked}/${c.total}`}
            selected={category === c.category}
            onPress={() => setCategory(c.category)}
          />
        ))}
      </Row>

      {inCategory(list, category).length === 0 ? (
        <EmptyView text="這個分類還沒有成就。" glyph="🏅" />
      ) : (
        sortAchievements(inCategory(list, category)).map((a) => {
          const on = picked.includes(a.id);
          const full = !on && picked.length >= slots;
          return (
            <Card key={a.id}>
              <Title>
                {a.state === 'UNLOCKED' ? '🏅' : a.hidden ? '❔' : '🔒'} {a.title}
              </Title>
              <Body muted>
                {STATE_LABEL[a.state]}・{RARITY_LABEL[a.rarity]}
                {a.unlockedAt ? `・${new Date(a.unlockedAt).toLocaleDateString('zh-TW')} 解鎖` : ''}
              </Body>
              <Body>{a.description}</Body>
              {a.progress && a.state !== 'UNLOCKED' && (
                <Body muted>
                  進度 {a.progress.value.toLocaleString('zh-TW')} / {a.progress.target.toLocaleString('zh-TW')}
                </Body>
              )}
              {a.state === 'UNLOCKED' && slots > 0 && (
                <Button
                  label={on ? '取消展示' : full ? `展示已滿（${slots} 個）` : '展示'}
                  kind="secondary"
                  disabled={full}
                  onPress={() => setPicked((p) => toggleShowcase(p, a.id, slots))}
                />
              )}
            </Card>
          );
        })
      )}
    </Screen>
  );
}
