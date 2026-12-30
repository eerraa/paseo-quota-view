import type { PluginPopoverProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { createContext, useContext, useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { formatLeft, formatTime, formatUsd } from "../shared/format.ts";
import { overviewRpc, type OverviewAccount, type OverviewProvider, type OverviewWindow } from "../shared/overview.ts";

type Theme = PluginPopoverProps["theme"];
/** Quota View의 공급자 색. 소스 아이콘(assets/)과 같다. */
const BRAND = { claude: "#cf6a48", codex: "#7a5ad6", "openai-api": "#23967a" } as const;

/** 남은 비율(%)의 경고 기준. Quota View의 화면과 같다. */
const LOW = 20, OUT = 5;

/** 계정마다 제목 한 줄, 그 아래 한도마다 한 줄. 사용량 카드와 달리 계정 사이를 띄울 수 있다. */
export function OverviewPopover({ theme, host }: PluginPopoverProps) {
  const read = useRpc(overviewRpc);
  // 서버가 15초 동안 같은 응답을 나눠 쓰므로 열 때마다 불러도 Quota View 요청은 늘지 않는다.
  const { data, isFetching, isError, refetch } = useQuery({ queryKey: ["quota-view-overview", host.id], queryFn: () => read({}), staleTime: 0 });
  const styles = useMemo(() => createStyles(theme), [theme]);
  const problem = isError ? "Paseo에서 값을 가져오지 못했습니다." : data?.error;
  return (
    <Styles.Provider value={styles}>
      <View style={styles.root} testID="quota-view-overview">
        <View style={styles.header}>
          <Text style={styles.heading}>Quota View</Text>
          <Text style={styles.muted}>남은 비율</Text>
          <View style={styles.grow} />
          <Pressable accessibilityRole="button" accessibilityLabel="새로 고침" disabled={isFetching} onPress={() => void refetch()} hitSlop={8} style={isFetching && styles.faded}>
            <Icon name="RotateCw" size={14} color={theme.colors.foregroundMuted} />
          </Pressable>
        </View>
        <ScrollView style={styles.scroll} contentContainerStyle={styles.body}>
          {problem ? <Text style={styles.danger}>{problem}</Text> : null}
          {!problem && !data ? <Text style={styles.muted}>불러오는 중</Text> : null}
          {!problem && data?.stopped ? (
            <Text style={styles.warning}>{`Quota View 수집이 ${data.stopped.since ? `${formatTime(data.stopped.since)} 이후 ` : ""}멈췄습니다.`}</Text>
          ) : null}
          {!problem && data && !data.providers.length ? <Text style={styles.muted}>표시할 계정이 없습니다.</Text> : null}
          {problem ? null : data?.providers.map((provider) => <Provider key={provider.id} provider={provider} />)}
        </ScrollView>
      </View>
    </Styles.Provider>
  );
}

function Provider({ provider }: { provider: OverviewProvider }) {
  const styles = useStyles();
  const { costs, balances, disabled } = provider;
  // 하나뿐인 연결은 이름이 묶음 제목과 같으므로 다시 적지 않는다.
  const nameOf = (name: string) => (name === provider.label ? null : name);
  return (
    <View style={styles.provider}>
      <View style={styles.providerTitle}>
        <View style={[styles.mark, provider.id !== "claude" && styles.round, provider.id === "openai-api" ? styles.hollow : { backgroundColor: BRAND[provider.id] }]} />
        <Text style={styles.providerName}>{provider.label}</Text>
      </View>
      {provider.accounts.map((account) => <Account key={account.id} account={account} />)}
      {costs.length || balances.length ? (
        <View style={styles.account}>
          {costs.map((c) => <Money key={c.id} label={[nameOf(c.name), c.label]} value={c.usd === null ? "확인 불가" : formatUsd(c.usd)} />)}
          {balances.map((b) => <Money key={b.id} label={[nameOf(b.name), `조직 잔액 (${formatTime(b.recordedAt)} 직접 입력)`]} value={formatUsd(b.usd)} />)}
        </View>
      ) : null}
      {disabled.length ? <Text style={styles.muted}>{`비활성 ${disabled.length}개: ${disabled.join(", ")}`}</Text> : null}
    </View>
  );
}

function Account({ account }: { account: OverviewAccount }) {
  const styles = useStyles();
  const { name, plan, status, until, checkedAt, windows, empty } = account;
  return (
    <View style={styles.account} testID={`quota-view-account-${account.id}`}>
      <View style={styles.row}>
        <Text style={styles.name}>{name}</Text>
        {plan ? <Text style={styles.muted}>{plan}</Text> : null}
        <View style={styles.grow} />
        {status ? <Text style={styles.danger}>{until ? `${status} · ${formatTime(until)}까지` : status}</Text> : null}
      </View>
      {windows.map((w) => <Limit key={w.id} window={w} />)}
      {checkedAt ? <Text style={[styles.muted, styles.indent]}>{`${formatTime(checkedAt)} 확인`}</Text> : null}
      {empty.map((line) => <Text key={line} style={styles.muted}>{line}</Text>)}
    </View>
  );
}

function Limit({ window }: { window: OverviewWindow }) {
  const styles = useStyles();
  const { label, remainingPercent: left, resetsAt, observedAt, notStarted } = window;
  const remaining = resetsAt ? formatLeft(resetsAt, Date.now()) : null;
  const time = notStarted ? "사용 전" : remaining ? `${remaining} 뒤` : "";
  const tone = left <= OUT ? styles.barDanger : left <= LOW ? styles.barWarning : styles.barOk;
  return (
    <>
      <View style={styles.row}>
        <Text style={styles.label} numberOfLines={2}>{label}</Text>
        <View style={styles.track}><View style={[styles.bar, tone, { width: `${Math.max(0, Math.min(100, left))}%` }]} /></View>
        <Text style={styles.percent}>{`${Math.round(left)}%`}</Text>
        <Text style={styles.time} numberOfLines={1}>{time}</Text>
      </View>
      {observedAt ? <Text style={[styles.muted, styles.indent]}>{`오래된 값, ${formatTime(observedAt)}`}</Text> : null}
    </>
  );
}

function Money({ label, value }: { label: (string | null)[]; value: string }) {
  const styles = useStyles();
  return (
    <View style={styles.row}>
      <Text style={[styles.muted, styles.grow]}>{label.filter(Boolean).join(" · ")}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

const Styles = createContext<ReturnType<typeof createStyles> | null>(null);
function useStyles() {
  const styles = useContext(Styles);
  if (!styles) throw new Error("OverviewPopover 안에서만 쓴다");
  return styles;
}

function createStyles({ colors, fontSize }: Theme) {
  const small = fontSize?.sm ?? 12, base = fontSize?.base ?? 14;
  return StyleSheet.create({
    root: { flex: 1, minHeight: 0, width: "100%" },
    header: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 10 },
    heading: { color: colors.foreground, fontSize: base, fontWeight: "600" },
    scroll: { flex: 1 },
    body: { paddingHorizontal: 14, paddingBottom: 14, gap: 16 },
    provider: { gap: 9 },
    providerTitle: { flexDirection: "row", alignItems: "center", gap: 7 },
    mark: { width: 10, height: 10, borderRadius: 2 },
    round: { borderRadius: 5 },
    hollow: { borderWidth: 2.5, borderColor: BRAND["openai-api"] },
    providerName: { color: colors.foreground, fontSize: small, fontWeight: "600" },
    account: { gap: 3, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
    row: { flexDirection: "row", alignItems: "center", gap: 8 },
    name: { color: colors.foreground, fontSize: base, fontWeight: "600", flexShrink: 1 },
    label: { width: 52, color: colors.foregroundMuted, fontSize: small },
    indent: { marginLeft: 60 },
    muted: { color: colors.foregroundMuted, fontSize: small },
    value: { color: colors.foreground, fontSize: small },
    danger: { color: colors.statusDanger, fontSize: small },
    warning: { color: colors.statusWarning, fontSize: small },
    grow: { flex: 1 },
    faded: { opacity: 0.4 },
    track: { flex: 1, height: 6, borderRadius: 3, backgroundColor: colors.surface2, overflow: "hidden" },
    bar: { height: 6, borderRadius: 3 },
    barOk: { backgroundColor: colors.statusSuccess },
    barWarning: { backgroundColor: colors.statusWarning },
    barDanger: { backgroundColor: colors.statusDanger },
    percent: { width: 38, textAlign: "right", color: colors.foreground, fontSize: small, fontWeight: "600" },
    time: { width: 92, textAlign: "right", color: colors.foregroundMuted, fontSize: small },
  });
}
