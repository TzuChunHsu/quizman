/**
 * Unified Loading, Error, Matchmaking, Game Prep & Transaction Recovery Components (V5 Part E: E01–E07).
 *
 * - Adheres to QuizMan editorial tokens (`../theme`), dark mode, and Reduced Motion.
 * - Never fabricates progress percentages; uses indeterminate spinners when total bytes are unknown.
 * - Game Preparation Screen renders curated local trivia snippets (never leaks live questions or calls extra APIs).
 * - Matchmaking Screen displays real elapsed wait time and transparent bot disclosure when applicable.
 * - Transaction Recovery Banner protects against double-charging on client timeout (pending webhook / AdMob SSV).
 */
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { pickLoadingTrivia } from '../lib/loading-trivia';
import { computeRealProgress, resolveLoadingTier, type TransactionRecoveryState } from '../lib/loading.logic';
import { DISPLAY_FONT, font, makeThemedStyles, radius, space, usePalette } from '../theme';
import { LoadingView } from './campus';
import { Button } from './ui';

export function InlineLoading({ label = '載入中…', elapsedMs = 250 }: { label?: string; elapsedMs?: number }) {
  const styles = useStyles();
  const palette = usePalette();
  const tier = resolveLoadingTier(elapsedMs);
  if (tier === 'IMMEDIATE') return null;
  return (
    <View style={styles.inlineRow} accessibilityRole="progressbar" accessibilityLabel={label}>
      <ActivityIndicator size="small" color={palette.buzzer} />
      <Text style={styles.inlineText}>{label}</Text>
    </View>
  );
}

export function SkeletonCard({ lines = 3 }: { lines?: number }) {
  const styles = useStyles();
  return (
    <View style={styles.skeletonCard} accessibilityLabel="內容載入中">
      {Array.from({ length: lines }).map((_, idx) => (
        <View key={idx} style={[styles.skeletonLine, idx === lines - 1 && styles.skeletonShort]} />
      ))}
    </View>
  );
}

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
        <View style={styles.triviaBox}>
          <Text style={styles.triviaText}>{pickLoadingTrivia(triviaSeed)}</Text>
        </View>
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
      <View style={styles.triviaBox}>
        <Text style={styles.triviaLabel}>冷知識</Text>
        <Text style={styles.triviaText}>{pickLoadingTrivia(triviaSeed)}</Text>
      </View>
      <View style={styles.inlineRow}>
        <ActivityIndicator size="small" color={palette.buzzer} />
        <Text style={styles.inlineText}>{statusLabel}</Text>
      </View>
    </View>
  );
}

export function MatchmakingScreen({
  elapsedSeconds,
  tierLabel,
  statusText = '正在尋找實力相近的對手…',
  botNotice,
  onCancel,
}: {
  elapsedSeconds: number;
  tierLabel: string;
  statusText?: string;
  botNotice?: string | null;
  onCancel: () => void;
}) {
  const styles = useStyles();
  const palette = usePalette();
  return (
    <View style={styles.centerBox} accessibilityLiveRegion="polite">
      <Text style={styles.kicker}>排位配對・{tierLabel}</Text>
      <ActivityIndicator size="large" color={palette.buzzer} />
      <Text style={styles.title}>{statusText}</Text>
      <Text style={styles.clockText}>已等待 {Math.max(0, Math.floor(elapsedSeconds))} 秒</Text>
      {botNotice ? <Text style={styles.hint}>{botNotice}</Text> : null}
      <Button label="取消配對" kind="quiet" compact onPress={onCancel} />
    </View>
  );
}

export function ReconnectingOverlay({ attempt = 1, onCancel }: { attempt?: number; onCancel?: () => void }) {
  const styles = useStyles();
  const palette = usePalette();
  return (
    <View style={styles.banner} accessibilityLiveRegion="assertive">
      <ActivityIndicator size="small" color={palette.buzzer} />
      <Text style={styles.bannerText}>網路不穩，正在重新連線（第 {attempt} 次）…</Text>
      {onCancel ? <Button label="離開" kind="quiet" compact onPress={onCancel} /> : null}
    </View>
  );
}

export function TransactionRecoveryBanner({
  state,
  message,
  onResync,
}: {
  state: TransactionRecoveryState;
  message: string;
  onResync?: () => void;
}) {
  const styles = useStyles();
  if (state === 'IDLE' || state === 'CONFIRMED') return null;
  return (
    <View style={styles.banner} accessibilityLiveRegion="polite">
      <Text style={styles.bannerText}>{message}</Text>
      {onResync && (state === 'PENDING_WEBHOOK' || state === 'PENDING_AD_SSV' || state === 'NEEDS_RESYNC') ? (
        <Button label="重新同步權益" compact onPress={onResync} />
      ) : null}
    </View>
  );
}

export function StateFeedbackCard({
  kind,
  title,
  message,
  actionLabel,
  onAction,
}: {
  kind: 'ERROR' | 'EMPTY' | 'OFFLINE' | 'MAINTENANCE';
  title: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const styles = useStyles();
  const kickerMap = {
    ERROR: '發生錯誤',
    EMPTY: '目前沒有內容',
    OFFLINE: '離線模式',
    MAINTENANCE: '系統維護中',
  } as const;
  return (
    <View style={styles.centerBox} accessibilityLiveRegion="polite">
      <Text style={styles.kicker}>{kickerMap[kind]}</Text>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.body}>{message}</Text>
      {actionLabel && onAction ? <Button label={actionLabel} compact onPress={onAction} /> : null}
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
      borderRadius: radius.tile,
    },
    kicker: { fontSize: font.small, fontWeight: '700', color: palette.buzzer },
    title: { fontFamily: DISPLAY_FONT, fontSize: font.title, color: palette.ink, textAlign: 'center' },
    body: { fontSize: font.body, color: palette.inkSoft, textAlign: 'center' },
    hint: { fontSize: font.small, color: palette.inkSoft, textAlign: 'center' },
    clockText: { fontSize: font.lead, fontWeight: '700', color: palette.ink },
    inlineRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.xs },
    inlineText: { fontSize: font.small, color: palette.inkSoft },
    skeletonCard: {
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      padding: space.lg,
      gap: space.sm,
      borderWidth: 1,
      borderColor: palette.line,
    },
    skeletonLine: { height: 14, borderRadius: radius.sm, backgroundColor: palette.line, width: '100%' },
    skeletonShort: { width: '60%' },
    progressTrack: {
      width: '100%',
      height: 8,
      borderRadius: radius.pill,
      backgroundColor: palette.line,
      overflow: 'hidden',
    },
    progressFill: { height: '100%', backgroundColor: palette.buzzer },
    recoveryActions: { alignItems: 'center', gap: space.sm, marginTop: space.sm },
    btnRow: { flexDirection: 'row', gap: space.sm },
    triviaBox: {
      width: '100%',
      backgroundColor: palette.plaster,
      borderRadius: radius.tile,
      padding: space.md,
      borderWidth: 1,
      borderColor: palette.line,
      gap: space.xs,
    },
    triviaLabel: { fontSize: font.caption, fontWeight: '700', color: palette.buzzer },
    triviaText: { fontSize: font.small, color: palette.ink },
    banner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: space.sm,
      padding: space.md,
      borderRadius: radius.md,
      backgroundColor: palette.plaster,
      borderWidth: 1,
      borderColor: palette.line,
    },
    bannerText: { flex: 1, fontSize: font.small, color: palette.ink },
  }),
);
