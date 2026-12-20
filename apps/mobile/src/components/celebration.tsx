import { useState } from 'react';
import { useRouter } from 'expo-router';
import { Image } from 'expo-image';
import { View, Text, StyleSheet } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { AwardsView } from '../lib/record.logic';
import { Dialog } from './game';
import { Badge } from './PlayerRecord';
import { Button } from './ui';

export function Celebration({ ids, level }: { ids: string[]; level?: number }) {
  const [closed, setClosed] = useState(false);
  const router = useRouter();
  const achievements = ids.filter((id) => !id.startsWith('ms:'));
  const data = useQuery({
    queryKey: ['me', 'achievements'],
    queryFn: ({ signal }) => api<AwardsView>('/v1/me/achievements', { signal }),
    enabled: !closed && achievements.length > 0,
  });
  const unlocked = data.data?.achievements.filter((a) => achievements.includes(a.id) && a.state === 'UNLOCKED') ?? [];
  const close = () => setClosed(true);
  if (closed || (!level && !ids.length)) return null;
  return (
    <Dialog visible title={achievements.length ? '解鎖成就' : level ? '等級提升' : '達成里程碑'} onClose={close}>
      <View style={{ backgroundColor: '#101216', borderRadius: 18, overflow: 'hidden' }}>
        {achievements.length > 0 && (
          <View style={styles.stage}>
            <Image
              source={require('../../assets/p0/achievement-unlock-burst.webp')}
              style={StyleSheet.absoluteFill}
              contentFit="contain"
              accessible={false}
            />
            {unlocked[0] ? (
              <Badge a={unlocked[0]} size={68} bare />
            ) : (
              <Text style={styles.label}>＋{achievements.length}</Text>
            )}
          </View>
        )}
        {level ? (
          <View style={styles.stage}>
            <Image
              source={require('../../assets/p0/player-level-up-burst.webp')}
              style={StyleSheet.absoluteFill}
              contentFit="contain"
              accessible={false}
            />
            <Text style={styles.level} numberOfLines={1} adjustsFontSizeToFit accessibilityLabel={'等級 ' + level}>
              {level}
            </Text>
          </View>
        ) : null}
        {unlocked.length > 0 && <Text style={styles.label}>{unlocked.map((a) => a.title).join('、')}</Text>}
        {ids.length > achievements.length && (
          <Text style={styles.label}>達成 {ids.length - achievements.length} 個里程碑</Text>
        )}
      </View>
      {!!ids.length && (
        <Button
          compact
          label="查看成就"
          onPress={() => {
            close();
            router.push('/achievements');
          }}
        />
      )}
      <Button kind="secondary" label="繼續" onPress={close} />
    </Dialog>
  );
}
const styles = StyleSheet.create({
  stage: { width: '100%', height: 152, alignItems: 'center', justifyContent: 'center' },
  level: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 22,
    textAlign: 'center',
    width: 54,
    transform: [{ translateY: 20 }],
  },
  label: { color: '#FFFFFF', textAlign: 'center', fontWeight: '800', fontSize: 17, padding: 8 },
});
