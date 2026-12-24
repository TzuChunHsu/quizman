/**
 * Unified Loading, Error, Matchmaking, Game Prep & Transaction Recovery Components (V5 Part E: E01–E07).
 *
 * - Adheres to QuizMan editorial tokens (`../theme`), dark mode, and Reduced Motion.
 * - Never fabricates progress percentages; uses indeterminate spinners when total bytes are unknown.
 * - Game Preparation Screen renders curated local trivia snippets (never leaks live questions or calls extra APIs).
 * - Matchmaking Screen displays real elapsed wait time and transparent bot disclosure when applicable.
 * - Transaction Recovery Banner protects against double-charging on client timeout (pending webhook / AdMob SSV).
 */
import { CutPanel } from './block';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { pickLoadingTrivia } from '../lib/loading-trivia';
import { computeRealProgress, resolveLoadingTier } from '../lib/loading.logic';
import { DISPLAY_FONT, font, makeThemedStyles, radius, space, usePalette } from '../theme';
import { LoadingView } from './campus';
import { Button } from './ui';

export function FullScreenLoading({
  title = '準備中…',
  subtitle,
  elapsedMs = 1500,
  loadedBytes = null,
  totalBytes = null,
  triviaSeed,
  onRetry,
  onCancel,
}: {
  title?: string;
  subtitle?: string;
  elapsedMs?: number;
  loadedBytes?: number | null;
  totalBytes?: number | null;
  triviaSeed?: number;
  onRetry?: () => void;
  onCancel?: () => void;
}) {
  const styles = useStyles();
  const tier = resolveLoadingTier(elapsedMs);
  const progress = computeRealProgress(loadedBytes, totalBytes);
  return (
    <View style={styles.centerBox} accessibilityLiveRegion="polite">
      <LoadingView text={title} />
      {triviaSeed !== undefined && elapsedMs >= 1_000 ? (
        <CutPanel cut={14} lip={5} style={styles.triviaBox}>
          <Text style={styles.triviaText}>{pickLoadingTrivia(triviaSeed)}</Text>
        </CutPanel>
      ) : null}
      {subtitle ? <Text style={styles.body}>{subtitle}</Text> : null}
      {!progress.indeterminate && progress.ratio !== null ? (
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${Math.round(progress.ratio * 100)}%` }]} />
        </View>
      ) : null}
      {tier === 'STATUS' ? <Text style={styles.hint}>正在連線伺服器，請稍候…</Text> : null}
      {tier === 'TIMEOUT_RECOVERY' ? (
        <View style={styles.recoveryActions}>
          <Text style={styles.hint}>
            {onRetry && onCancel ? '等待時間比平常久，你可以重試或取消。' : '等待時間比平常久。'}
          </Text>
          <View style={styles.btnRow}>
            {onRetry ? <Button label="重試" compact onPress={onRetry} /> : null}
            {onCancel ? <Button label="取消" kind="quiet" compact onPress={onCancel} /> : null}
          </View>
        </View>
      ) : onCancel ? (
        <Button label="返回" kind="quiet" compact onPress={onCancel} />
      ) : null}
    </View>
  );
}

export function GamePrepScreen({
  modeLabel,
  topicLabel,
  ruleTip,
  statusLabel = '正在準備題目…',
  triviaSeed = 0,
}: {
  modeLabel: string;
  topicLabel?: string;
  ruleTip?: string;
  statusLabel?: string;
  triviaSeed?: number;
}) {
  const styles = useStyles();
  const palette = usePalette();
  return (
    <View style={styles.centerBox} accessibilityLiveRegion="polite">
      <Text style={styles.kicker}>{modeLabel}</Text>
      {topicLabel ? <Text style={styles.title}>{topicLabel}</Text> : null}
      {ruleTip ? <Text style={styles.body}>{ruleTip}</Text> : null}
      <CutPanel cut={14} lip={5} style={styles.triviaBox}>
        <Text style={styles.triviaLabel}>冷知識</Text>
        <Text style={styles.triviaText}>{pickLoadingTrivia(triviaSeed)}</Text>
      </CutPanel>
      <View style={styles.inlineRow}>
        <ActivityIndicator size="small" color={palette.buzzer} />
        <Text style={styles.inlineText}>{statusLabel}</Text>
      </View>
    </View>
  );
}

const useStyles = makeThemedStyles((palette) =>
  StyleSheet.create({
    centerBox: {
      padding: space.xl,
      alignItems: 'center',
      justifyContent: 'center',
      gap: space.md,
      backgroundColor: palette.floor,
      borderRadius: radius.md,
    },
    kicker: { fontSize: font.small, fontFamily: DISPLAY_FONT, color: palette.buzzer },
    title: { fontFamily: DISPLAY_FONT, fontSize: font.title, color: palette.ink, textAlign: 'center' },
    body: { fontFamily: DISPLAY_FONT, fontSize: font.body, color: palette.inkSoft, textAlign: 'center' },
    hint: { fontFamily: DISPLAY_FONT, fontSize: font.small, color: palette.inkSoft, textAlign: 'center' },
    inlineRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.xs },
    inlineText: { fontFamily: DISPLAY_FONT, fontSize: font.small, color: palette.inkSoft },
    progressTrack: {
      width: '100%',
      height: 8,
      borderRadius: radius.md,
      backgroundColor: palette.line,
      overflow: 'hidden',
    },
    progressFill: { height: '100%', backgroundColor: palette.buzzer },
    recoveryActions: { alignItems: 'center', gap: space.sm, marginTop: space.sm },
    btnRow: { flexDirection: 'row', gap: space.sm },
    triviaBox: { width: '100%', padding: space.md, gap: space.xs },
    triviaLabel: { fontSize: font.caption, fontFamily: DISPLAY_FONT, color: palette.buzzer },
    triviaText: { fontFamily: DISPLAY_FONT, fontSize: font.small, color: palette.ink },
  }),
);
