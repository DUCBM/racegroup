import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import * as XLSX from 'xlsx';
import {
  Trophy,
  RefreshCw,
  Download,
  Search,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  Clock,
  Users,
  CloudDownload,
  Award,
  Ban,
  CheckCircle2,
  Loader2,
  Timer,
  Check,
  StickyNote,
  X,
} from 'lucide-react';
import { RaceResult, Team, TeamCategory, TeamMember, TeamRankingRow } from '../../types';
import { api } from '../../lib/database';
import {
  calcTeamPoints,
  formatSecondsToTime,
  normalizeRaceStatus,
  parseGender,
} from '../../utils/rules';
import {
  loadCheckedMembersFromCookie,
  loadTeamNotesFromCookie,
  saveCheckedMembersToCookie,
  saveTeamNotesToCookie,
} from '../../utils/rankingCookies';

interface AdminRankingTabProps {
  teams: Team[];
  members: TeamMember[];
  onFeedback?: (fb: { type: 'success' | 'error'; message: string }) => void;
}

interface MemberWithResult {
  member: TeamMember;
  bib: string;
  chiptime: string;
  chiptimeSeconds: number | null;
  status: 'FIN' | 'DNF' | 'DNS' | 'DNQ' | 'PENDING';
  rawStatus: string;
  points: number;
  updatedAt: string | null;
}

const AUTO_REFRESH_MS = 60_000;

function formatSyncTimestamp(iso: string | null): string {
  if (!iso) return 'Chưa rõ';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Chưa rõ';
  return d.toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function getDisqualificationReason(row: TeamRankingRow): string {
  const reasons: string[] = [];
  if (row.dns_count >= 1) reasons.push(`${row.dns_count} DNS`);
  if (row.dnq_count >= 1) reasons.push(`${row.dnq_count} DNQ`);
  if (row.dnf_count >= 4) reasons.push(`${row.dnf_count} DNF (≥4)`);
  return reasons.length > 0 ? reasons.join(', ') : 'Không đủ ĐK';
}

function getRankBadgeClass(rank: number | null, isDisqualified: boolean): string {
  if (isDisqualified || rank === null) {
    return 'bg-slate-100 text-slate-400 border-slate-200';
  }
  if (rank === 1) return 'bg-amber-400 text-slate-950 border-amber-500 shadow-sm';
  if (rank === 2) return 'bg-slate-200 text-slate-900 border-slate-300 shadow-sm';
  if (rank === 3) return 'bg-orange-200 text-orange-950 border-orange-300 shadow-sm';
  if (rank === 4 || rank === 5) return 'bg-[#9f224e]/10 text-[#9f224e] border-[#9f224e]/30';
  return 'bg-slate-50 text-slate-600 border-slate-200';
}

function getRowAccentClass(rank: number | null, isDisqualified: boolean): string {
  if (isDisqualified) return 'border-l-4 border-l-rose-400 bg-rose-50/20';
  if (rank === 1) return 'border-l-4 border-l-amber-400 bg-amber-50/25';
  if (rank === 2) return 'border-l-4 border-l-slate-400 bg-slate-50/50';
  if (rank === 3) return 'border-l-4 border-l-orange-400 bg-orange-50/20';
  if (rank === 4 || rank === 5) return 'border-l-4 border-l-[#9f224e] bg-[#9f224e]/[0.02]';
  return 'border-l-4 border-l-transparent';
}

function getStatusBadge(status: MemberWithResult['status']) {
  switch (status) {
    case 'FIN':
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
          FIN
        </span>
      );
    case 'DNF':
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
          DNF
        </span>
      );
    case 'DNS':
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
          DNS
        </span>
      );
    case 'DNQ':
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold bg-red-100 text-red-800 border border-red-300">
          DNQ
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-slate-100 text-slate-500 border border-slate-200">
          Chưa KQ
        </span>
      );
  }
}

export function AdminRankingTab({ teams, members, onFeedback }: AdminRankingTabProps) {
  const [rankings, setRankings] = useState<TeamRankingRow[]>([]);
  const [raceResultsMap, setRaceResultsMap] = useState<Map<string, RaceResult>>(new Map());
  const [fallbackBibByUserId, setFallbackBibByUserId] = useState<Map<string, string>>(new Map());
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [syncingApi, setSyncingApi] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [lastFetchedAt, setLastFetchedAt] = useState<Date | null>(null);
  const [autoRefresh, setAutoRefresh] = useState<boolean>(true);

  const [categoryTab, setCategoryTab] = useState<TeamCategory>('42km');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [eligibilityFilter, setEligibilityFilter] = useState<'all' | 'valid' | 'dq'>('all');
  const [expandedTeamIds, setExpandedTeamIds] = useState<Set<string>>(new Set());

  // Cookie-persisted judge verification state (riêng trên từng máy)
  const [checkedMemberIds, setCheckedMemberIds] = useState<Set<string>>(() =>
    loadCheckedMembersFromCookie()
  );
  const [teamNotes, setTeamNotes] = useState<Record<string, string>>(() =>
    loadTeamNotesFromCookie()
  );
  const [savedNoteTeamId, setSavedNoteTeamId] = useState<string | null>(null);
  const noteSaveTimerRef = useRef<number | null>(null);
  const teamNotesRef = useRef<Record<string, string>>(teamNotes);
  teamNotesRef.current = teamNotes;
  const savedBadgeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (noteSaveTimerRef.current !== null) {
        window.clearTimeout(noteSaveTimerRef.current);
      }
      if (savedBadgeTimerRef.current !== null) {
        window.clearTimeout(savedBadgeTimerRef.current);
      }
    };
  }, []);

  const flashNoteSaved = useCallback((teamId: string) => {
    setSavedNoteTeamId(teamId);
    if (savedBadgeTimerRef.current !== null) {
      window.clearTimeout(savedBadgeTimerRef.current);
    }
    savedBadgeTimerRef.current = window.setTimeout(() => {
      setSavedNoteTeamId((curr) => (curr === teamId ? null : curr));
    }, 1800);
  }, []);

  const toggleMemberCheck = useCallback((memberId: string) => {
    setCheckedMemberIds((prev) => {
      const next = new Set(prev);
      if (next.has(memberId)) next.delete(memberId);
      else next.add(memberId);
      saveCheckedMembersToCookie(next);
      return next;
    });
  }, []);

  const setTeamMembersChecked = useCallback((memberIds: string[], checked: boolean) => {
    setCheckedMemberIds((prev) => {
      const next = new Set(prev);
      for (const id of memberIds) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      saveCheckedMembersToCookie(next);
      return next;
    });
  }, []);

  const handleTeamNoteChange = useCallback(
    (teamId: string, value: string) => {
      setTeamNotes((prev) => {
        const next = { ...prev };
        if (value.length > 0) next[teamId] = value;
        else delete next[teamId];
        teamNotesRef.current = next;
        return next;
      });

      if (noteSaveTimerRef.current !== null) {
        window.clearTimeout(noteSaveTimerRef.current);
      }
      noteSaveTimerRef.current = window.setTimeout(() => {
        saveTeamNotesToCookie(teamNotesRef.current);
        flashNoteSaved(teamId);
      }, 250);
    },
    [flashNoteSaved]
  );

  const handleFlushTeamNote = useCallback(
    (teamId: string) => {
      if (noteSaveTimerRef.current !== null) {
        window.clearTimeout(noteSaveTimerRef.current);
        noteSaveTimerRef.current = null;
      }
      saveTeamNotesToCookie(teamNotesRef.current);
      if (teamNotesRef.current[teamId]?.trim()) {
        flashNoteSaved(teamId);
      }
    },
    [flashNoteSaved]
  );

  const handleClearTeamNote = useCallback((teamId: string) => {
    if (noteSaveTimerRef.current !== null) {
      window.clearTimeout(noteSaveTimerRef.current);
      noteSaveTimerRef.current = null;
    }
    setTeamNotes((prev) => {
      const next = { ...prev };
      delete next[teamId];
      teamNotesRef.current = next;
      saveTeamNotesToCookie(next);
      return next;
    });
    setSavedNoteTeamId((curr) => (curr === teamId ? null : curr));
  }, []);

  const membersRef = useRef<TeamMember[]>(members);
  membersRef.current = members;

  const loadRankingData = useCallback(async (isSilent = false) => {
    if (isSilent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);

    try {
      const currentMembers = membersRef.current;

      // 1. Lấy bảng xếp hạng tổng hợp từ view public.team_ranking
      const rankingRows = await api.getTeamRanking();

      // 2. Bổ sung số BIB từ marathon_registrations.so_bib cho các VĐV thiếu team_members.bib_number
      const missingBibUserIds = Array.from(
        new Set(
          currentMembers
            .filter((m) => !(m.bib_number && m.bib_number.trim()))
            .map((m) => String(m.user_id || '').trim())
            .filter(Boolean)
        )
      );

      const nextFallbackBibs = new Map<string, string>();
      if (missingBibUserIds.length > 0) {
        try {
          const regs = await api.getRegistrationsByUserIds(missingBibUserIds);
          regs.forEach((reg, uid) => {
            const bib = String(reg.so_bib || '').trim();
            if (bib) nextFallbackBibs.set(uid, bib);
          });
        } catch (regErr) {
          console.warn('Fallback BIB lookup warning:', regErr);
        }
      }

      // 3. Gom toàn bộ BIB và truy vấn race_results theo batch 200 BIB
      const allBibs: string[] = [];
      for (const m of currentMembers) {
        const directBib = String(m.bib_number || '').trim();
        const fallbackBib = nextFallbackBibs.get(String(m.user_id || '').trim()) || '';
        const resolved = directBib || fallbackBib;
        if (resolved) allBibs.push(resolved);
      }

      const resultsMap = await api.getRaceResultsByBibs(allBibs);

      setRankings(rankingRows);
      setFallbackBibByUserId(nextFallbackBibs);
      setRaceResultsMap(resultsMap);
      setLastFetchedAt(new Date());
    } catch (err: any) {
      const msg = err?.message || 'Không thể tải bảng xếp hạng.';
      setError(msg);
      if (!isSilent) {
        onFeedback?.({ type: 'error', message: msg });
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [onFeedback]);

  useEffect(() => {
    loadRankingData(false);
  }, [loadRankingData]);

  // Reload BIB mapping silently if members list length changes after initial load
  const prevMemberCountRef = useRef<number>(members.length);
  useEffect(() => {
    if (prevMemberCountRef.current !== members.length) {
      prevMemberCountRef.current = members.length;
      loadRankingData(true);
    }
  }, [members.length, loadRankingData]);

  // Polling 60s (không dùng WebSocket để tiết kiệm kết nối Supabase Free)
  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => {
      loadRankingData(true);
    }, AUTO_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [autoRefresh, loadRankingData]);

  const handleTriggerApiSync = async () => {
    if (syncingApi) return;
    setSyncingApi(true);
    setError(null);
    try {
      const res = await api.triggerRaceResultsSync();
      const countText =
        typeof res.total_synced === 'number'
          ? `${res.total_synced} dòng (${res.valid_times ?? res.total_synced} có ChipTime hợp lệ)`
          : 'dữ liệu mới nhất';
      onFeedback?.({
        type: 'success',
        message: `Đã đồng bộ thành công ${countText} từ RaceResult API.`,
      });
      await loadRankingData(true);
    } catch (err: any) {
      const msg = err?.message || 'Không thể đồng bộ từ RaceResult API.';
      setError(msg);
      onFeedback?.({ type: 'error', message: msg });
    } finally {
      setSyncingApi(false);
    }
  };

  // Map members & race results per team
  const teamMembersMap = useMemo(() => {
    const map = new Map<string, { official: MemberWithResult[]; reserve: MemberWithResult[] }>();
    const teamCatMap = new Map<string, TeamCategory>();
    teams.forEach((t) => teamCatMap.set(t.id, t.category));
    rankings.forEach((r) => teamCatMap.set(r.team_id, r.category));

    for (const m of members) {
      const category = teamCatMap.get(m.team_id) || (m.distance?.includes('21') ? '21km' : '42km');
      const directBib = String(m.bib_number || '').trim();
      const fallbackBib = fallbackBibByUserId.get(String(m.user_id || '').trim()) || '';
      const bib = directBib || fallbackBib;
      const result = bib ? raceResultsMap.get(bib) : undefined;

      const chiptimeSeconds = result?.chiptime_seconds ?? null;
      const status = normalizeRaceStatus(result?.status, chiptimeSeconds, category);
      const points = status === 'FIN' ? calcTeamPoints(category, m.gender, chiptimeSeconds) : 0;

      const entry: MemberWithResult = {
        member: m,
        bib,
        chiptime: result?.chiptime?.trim() || '—',
        chiptimeSeconds,
        status,
        rawStatus: result?.status ?? '',
        points,
        updatedAt: result?.updated_at ?? null,
      };

      const bucket = map.get(m.team_id) || { official: [], reserve: [] };
      if (m.role === 'official') bucket.official.push(entry);
      else bucket.reserve.push(entry);
      map.set(m.team_id, bucket);
    }

    const statusOrder: Record<MemberWithResult['status'], number> = {
      FIN: 0,
      DNF: 1,
      PENDING: 2,
      DNS: 3,
      DNQ: 4,
    };

    const sortList = (list: MemberWithResult[]) =>
      list.sort((a, b) => {
        if (b.points !== a.points) return b.points - a.points;
        if (statusOrder[a.status] !== statusOrder[b.status]) {
          return statusOrder[a.status] - statusOrder[b.status];
        }
        const aTime = a.chiptimeSeconds ?? Number.MAX_SAFE_INTEGER;
        const bTime = b.chiptimeSeconds ?? Number.MAX_SAFE_INTEGER;
        if (aTime !== bTime) return aTime - bTime;
        return a.member.full_name.localeCompare(b.member.full_name, 'vi');
      });

    map.forEach((bucket) => {
      sortList(bucket.official);
      sortList(bucket.reserve);
    });

    return map;
  }, [teams, members, rankings, fallbackBibByUserId, raceResultsMap]);

  // Latest updated_at from race_results
  const latestApiSyncAt = useMemo(() => {
    let latest: string | null = null;
    let latestMs = 0;
    raceResultsMap.forEach((r) => {
      if (!r.updated_at) return;
      const ms = new Date(r.updated_at).getTime();
      if (!Number.isNaN(ms) && ms > latestMs) {
        latestMs = ms;
        latest = r.updated_at;
      }
    });
    return latest;
  }, [raceResultsMap]);

  // Sort rankings with exact SQL tie-breaker order
  const sortRankings = useCallback((rows: TeamRankingRow[]) => {
    return [...rows].sort((a, b) => {
      if (a.is_disqualified !== b.is_disqualified) return a.is_disqualified ? 1 : -1;
      if (b.total_points !== a.total_points) return b.total_points - a.total_points;
      if (a.dnf_count !== b.dnf_count) return a.dnf_count - b.dnf_count;
      if (a.total_chiptime_seconds !== b.total_chiptime_seconds) {
        return a.total_chiptime_seconds - b.total_chiptime_seconds;
      }
      return a.team_name.localeCompare(b.team_name, 'vi');
    });
  }, []);

  const rankings42 = useMemo(
    () => sortRankings(rankings.filter((r) => r.category === '42km')),
    [rankings, sortRankings]
  );

  const rankings21 = useMemo(
    () => sortRankings(rankings.filter((r) => r.category === '21km')),
    [rankings, sortRankings]
  );

  const currentCategoryRows = categoryTab === '42km' ? rankings42 : rankings21;

  // Filtered rows for current category
  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return currentCategoryRows.filter((row) => {
      if (eligibilityFilter === 'valid' && row.is_disqualified) return false;
      if (eligibilityFilter === 'dq' && !row.is_disqualified) return false;

      if (!q) return true;
      if (row.team_name.toLowerCase().includes(q)) return true;

      const bucket = teamMembersMap.get(row.team_id);
      if (!bucket) return false;
      return [...bucket.official, ...bucket.reserve].some(
        (entry) =>
          entry.member.full_name.toLowerCase().includes(q) ||
          entry.bib.toLowerCase().includes(q)
      );
    });
  }, [currentCategoryRows, eligibilityFilter, searchTerm, teamMembersMap]);

  // Summary KPIs for current category
  const categoryStats = useMemo(() => {
    const validTeams = currentCategoryRows.filter((r) => !r.is_disqualified);
    const dqTeams = currentCategoryRows.filter((r) => r.is_disqualified);
    const leader = validTeams[0] || null;
    const totalFinished = currentCategoryRows.reduce((sum, r) => sum + r.finished_count, 0);
    const totalOfficial = currentCategoryRows.reduce((sum, r) => sum + r.official_count, 0);
    return {
      total: currentCategoryRows.length,
      validCount: validTeams.length,
      dqCount: dqTeams.length,
      leader,
      totalFinished,
      totalOfficial,
    };
  }, [currentCategoryRows]);

  const toggleExpandTeam = (teamId: string) => {
    setExpandedTeamIds((prev) => {
      const next = new Set(prev);
      if (next.has(teamId)) next.delete(teamId);
      else next.add(teamId);
      return next;
    });
  };

  const handleExportRankingExcel = () => {
    const mapSummaryRow = (row: TeamRankingRow) => ({
      'Hạng': row.is_disqualified || row.rank_in_category === null ? 'BỊ LOẠI' : row.rank_in_category,
      'Tên đội': row.team_name,
      'Cự ly': row.category.toUpperCase(),
      'Số VĐV CT': row.official_count,
      'FIN': row.finished_count,
      'DNF': row.dnf_count,
      'DNS': row.dns_count,
      'DNQ': row.dnq_count,
      'Chưa KQ': row.pending_count,
      'Điểm gốc': row.raw_points,
      'Trừ phạt DNF': row.dnf_count * 10,
      'Tổng điểm': row.total_points,
      'Tổng ChipTime': formatSecondsToTime(row.total_chiptime_seconds),
      'Tổng giây': row.total_chiptime_seconds,
      'Trạng thái': row.is_disqualified ? `Bị loại (${getDisqualificationReason(row)})` : 'Hợp lệ',
      'Ghi chú trọng tài': teamNotes[row.team_id] || '',
    });

    const detailRows: Record<string, string | number>[] = [];
    for (const row of [...rankings42, ...rankings21]) {
      const bucket = teamMembersMap.get(row.team_id);
      if (!bucket) continue;

      const allEntries = [
        ...bucket.official.map((e) => ({ entry: e, roleLabel: 'Chính thức' })),
        ...bucket.reserve.map((e) => ({ entry: e, roleLabel: 'Dự bị (không tính điểm)' })),
      ];

      for (const { entry, roleLabel } of allEntries) {
        detailRows.push({
          'Cự ly': row.category.toUpperCase(),
          'Hạng đội': row.is_disqualified || row.rank_in_category === null ? 'BỊ LOẠI' : row.rank_in_category,
          'Tên đội': row.team_name,
          'Vai trò': roleLabel,
          'Họ và tên': entry.member.full_name,
          'Giới tính': parseGender(entry.member.gender),
          'BIB': entry.bib || '',
          'ChipTime': entry.chiptime,
          'ChipTime (giây)': entry.chiptimeSeconds ?? '',
          'Trạng thái': entry.status === 'PENDING' ? 'Chưa có KQ' : entry.status,
          'Điểm': roleLabel === 'Chính thức' ? entry.points : 0,
          'Đã kiểm tra': checkedMemberIds.has(entry.member.id) ? 'Có' : '',
        });
      }
    }

    const wb = XLSX.utils.book_new();
    const ws42 = XLSX.utils.json_to_sheet(rankings42.map(mapSummaryRow));
    const ws21 = XLSX.utils.json_to_sheet(rankings21.map(mapSummaryRow));
    const wsDetail = XLSX.utils.json_to_sheet(detailRows);

    ws42['!cols'] = [
      { wch: 10 }, { wch: 34 }, { wch: 8 }, { wch: 11 }, { wch: 6 }, { wch: 6 },
      { wch: 6 }, { wch: 6 }, { wch: 9 }, { wch: 10 }, { wch: 13 }, { wch: 11 },
      { wch: 15 }, { wch: 12 }, { wch: 24 }, { wch: 34 },
    ];
    ws21['!cols'] = ws42['!cols'];
    wsDetail['!cols'] = [
      { wch: 8 }, { wch: 10 }, { wch: 32 }, { wch: 22 }, { wch: 28 }, { wch: 10 },
      { wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 12 }, { wch: 8 }, { wch: 12 },
    ];

    XLSX.utils.book_append_sheet(wb, ws42, 'Ranking 42km');
    XLSX.utils.book_append_sheet(wb, ws21, 'Ranking 21km');
    XLSX.utils.book_append_sheet(wb, wsDetail, 'Chi Tiet VDV');

    const stamp = new Date().toISOString().slice(0, 16).replace('T', '_').replace(':', '-');
    XLSX.writeFile(wb, `Bang_Xep_Hang_Dong_Doi_${stamp}.xlsx`);
  };

  return (
    <div className="space-y-5">
      {/* Toolbar: Category Switch + Actions */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setCategoryTab('42km')}
            className={`px-4 py-2.5 rounded-xl text-sm font-black transition flex items-center gap-2 cursor-pointer border ${
              categoryTab === '42km'
                ? 'bg-[#9f224e] text-white border-[#9f224e] shadow-sm shadow-[#9f224e]/20'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            <Trophy className="w-4 h-4" />
            <span>Bảng xếp hạng 42km</span>
            <span
              className={`text-xs font-bold px-1.5 py-0.5 rounded tabular-nums ${
                categoryTab === '42km' ? 'bg-white/20 text-white' : 'bg-slate-200/80 text-slate-600'
              }`}
            >
              {rankings42.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setCategoryTab('21km')}
            className={`px-4 py-2.5 rounded-xl text-sm font-black transition flex items-center gap-2 cursor-pointer border ${
              categoryTab === '21km'
                ? 'bg-[#9f224e] text-white border-[#9f224e] shadow-sm shadow-[#9f224e]/20'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            <Trophy className="w-4 h-4" />
            <span>Bảng xếp hạng 21km</span>
            <span
              className={`text-xs font-bold px-1.5 py-0.5 rounded tabular-nums ${
                categoryTab === '21km' ? 'bg-white/20 text-white' : 'bg-slate-200/80 text-slate-600'
              }`}
            >
              {rankings21.length}
            </span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            className={`px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 border transition cursor-pointer ${
              autoRefresh
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100/80'
                : 'bg-slate-50 text-slate-500 border-slate-200 hover:bg-slate-100'
            }`}
            title="Tự động tải lại bảng xếp hạng mỗi 60 giây (không tốn kết nối Realtime)"
          >
            <span
              className={`w-2 h-2 rounded-full ${
                autoRefresh ? 'bg-emerald-500 animate-pulse' : 'bg-slate-300'
              }`}
            />
            <span>Tự cập nhật 60s</span>
          </button>

          <button
            type="button"
            onClick={() => loadRankingData(true)}
            disabled={refreshing || loading}
            className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5 transition disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Làm mới Ranking</span>
          </button>

          <button
            type="button"
            onClick={handleTriggerApiSync}
            disabled={syncingApi}
            className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold flex items-center gap-1.5 transition disabled:opacity-50 cursor-pointer"
            title="Gọi Edge Function sync-race-results để kéo ngay dữ liệu mới nhất từ RaceResult API"
          >
            {syncingApi ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CloudDownload className="w-3.5 h-3.5" />
            )}
            <span>{syncingApi ? 'Đang kéo API...' : 'Đồng bộ lại từ API'}</span>
          </button>

          <button
            type="button"
            onClick={handleExportRankingExcel}
            disabled={rankings.length === 0}
            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 transition disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Xuất Excel Ranking</span>
          </button>
        </div>
      </div>

      {/* Error Alert */}
      {error && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium flex items-center gap-2.5">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* 4 Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-500">
            <span>Số đội {categoryTab.toUpperCase()}</span>
            <Users className="w-4 h-4 text-[#9f224e]" />
          </div>
          <div className="text-2xl font-black text-slate-900 tabular-nums">
            {categoryStats.total}
            <span className="text-xs font-semibold text-slate-500 ml-2">đội</span>
          </div>
          <div className="text-xs text-slate-600 flex items-center gap-3 tabular-nums">
            <span className="text-emerald-700 font-semibold">{categoryStats.validCount} hợp lệ</span>
            <span className="text-rose-600 font-semibold">{categoryStats.dqCount} bị loại</span>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-500">
            <span>Đội dẫn đầu ({categoryTab.toUpperCase()})</span>
            <Award className="w-4 h-4 text-amber-500" />
          </div>
          {categoryStats.leader ? (
            <>
              <div
                className="text-base font-black text-slate-900 truncate"
                title={categoryStats.leader.team_name}
              >
                {categoryStats.leader.team_name}
              </div>
              <div className="text-xs text-slate-600 flex items-center gap-3 tabular-nums">
                <span className="font-bold text-[#9f224e]">
                  {categoryStats.leader.total_points} điểm
                </span>
                <span className="text-slate-500">
                  {formatSecondsToTime(categoryStats.leader.total_chiptime_seconds)}
                </span>
              </div>
            </>
          ) : (
            <div className="text-sm font-semibold text-slate-400">Chưa có đội hợp lệ</div>
          )}
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-500">
            <span>VĐV hoàn thành</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-black text-slate-900 tabular-nums">
            {categoryStats.totalFinished}
            <span className="text-sm font-semibold text-slate-400">
              {' '}
              / {categoryStats.totalOfficial}
            </span>
          </div>
          <div className="text-xs text-slate-500 tabular-nums">
            {categoryStats.totalOfficial > 0
              ? `${Math.round((categoryStats.totalFinished / categoryStats.totalOfficial) * 100)}% VĐV chính thức đã có kết quả FIN`
              : 'Chưa có VĐV chính thức'}
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-500">
            <span>Đồng bộ API gần nhất</span>
            <Clock className="w-4 h-4 text-sky-600" />
          </div>
          <div className="text-sm font-black text-slate-900 tabular-nums">
            {formatSyncTimestamp(latestApiSyncAt)}
          </div>
          <div className="text-xs text-slate-500 tabular-nums">
            {lastFetchedAt
              ? `Trang vừa tải lúc ${lastFetchedAt.toLocaleTimeString('vi-VN')}`
              : 'Đang tải dữ liệu...'}
          </div>
        </div>
      </div>

      {/* Search & Eligibility Filter */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 flex flex-col md:flex-row md:items-center gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Tìm theo tên đội, họ tên VĐV hoặc số BIB..."
            className="w-full pl-10 pr-4 py-2 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-[#9f224e] focus:ring-2 focus:ring-[#9f224e]/15 text-sm outline-none transition"
          />
        </div>

        <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl self-start md:self-auto">
          {(
            [
              { id: 'all', label: `Tất cả (${categoryStats.total})` },
              { id: 'valid', label: `Hợp lệ (${categoryStats.validCount})` },
              { id: 'dq', label: `Bị loại (${categoryStats.dqCount})` },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setEligibilityFilter(f.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer tabular-nums ${
                eligibilityFilter === f.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Ranking Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <div className="flex items-center gap-2">
            <Timer className="w-3.5 h-3.5 text-[#9f224e]" />
            <span>
              Thứ tự xếp hạng: <strong>Điểm cao nhất</strong> → <strong>Ít DNF nhất</strong> →{' '}
              <strong>Tổng ChipTime nhanh nhất</strong>. Bấm vào từng đội để xem 15 VĐV chính thức.
            </span>
          </div>
          <span className="font-semibold text-slate-500 tabular-nums">
            Hiển thị {filteredRows.length}/{categoryStats.total} đội
          </span>
        </div>

        {loading ? (
          <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-500">
            <Loader2 className="w-7 h-7 animate-spin text-[#9f224e]" />
            <p className="text-sm font-medium">Đang tải bảng xếp hạng từ Supabase...</p>
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="py-14 px-4 text-center space-y-1">
            <Trophy className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-bold text-slate-700">
              Không tìm thấy đội phù hợp ở cự ly {categoryTab.toUpperCase()}
            </p>
            <p className="text-xs text-slate-500">
              Thử thay đổi từ khóa tìm kiếm hoặc bộ lọc trạng thái.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4 w-20 text-center">Hạng</th>
                  <th className="py-3 px-4 min-w-[220px]">Tên đội</th>
                  <th className="py-3 px-3 text-center">FIN</th>
                  <th className="py-3 px-3 text-center">DNF</th>
                  <th className="py-3 px-3 text-center">DNS/DNQ</th>
                  <th className="py-3 px-3 text-center">Chưa KQ</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Tổng ChipTime</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Điểm</th>
                  <th className="py-3 px-4 text-center whitespace-nowrap">Trạng thái</th>
                  <th className="py-3 px-3 w-10"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredRows.map((row) => {
                  const isExpanded = expandedTeamIds.has(row.team_id);
                  const bucket = teamMembersMap.get(row.team_id) || { official: [], reserve: [] };
                  const dnsDnqCount = row.dns_count + row.dnq_count;
                  const isTop5 = !row.is_disqualified && row.rank_in_category !== null && row.rank_in_category <= 5;
                  const teamOfficialIds = bucket.official.map((e) => e.member.id);
                  const teamAllIds = [...teamOfficialIds, ...bucket.reserve.map((e) => e.member.id)];
                  const officialCheckedCount = teamOfficialIds.filter((id) => checkedMemberIds.has(id)).length;
                  const totalCheckedCount = teamAllIds.filter((id) => checkedMemberIds.has(id)).length;
                  const allTeamChecked = teamAllIds.length > 0 && totalCheckedCount === teamAllIds.length;
                  const teamNote = teamNotes[row.team_id] || '';
                  const hasNote = teamNote.trim().length > 0;

                  return (
                    <React.Fragment key={row.team_id}>
                      <tr
                        onClick={() => toggleExpandTeam(row.team_id)}
                        className={`cursor-pointer hover:bg-slate-50/90 transition ${getRowAccentClass(
                          row.rank_in_category,
                          row.is_disqualified
                        )}`}
                      >
                        <td className="py-3.5 px-4 text-center">
                          <div
                            className={`inline-flex items-center justify-center min-w-[34px] h-8 px-2 rounded-lg border text-xs font-black tabular-nums ${getRankBadgeClass(
                              row.rank_in_category,
                              row.is_disqualified
                            )}`}
                          >
                            {row.is_disqualified || row.rank_in_category === null
                              ? 'LOẠI'
                              : `#${row.rank_in_category}`}
                          </div>
                        </td>

                        <td className="py-3.5 px-4">
                          <div className="font-bold text-slate-900 flex items-center gap-2 flex-wrap">
                            <span>{row.team_name}</span>
                            {isTop5 && (
                              <span className="text-[10px] font-black uppercase tracking-wider text-[#9f224e]">
                                Top {row.rank_in_category}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                            <span>
                              {row.official_count} VĐV chính thức
                              {bucket.reserve.length > 0 ? ` · ${bucket.reserve.length} dự bị` : ''}
                            </span>
                            {teamOfficialIds.length > 0 && (
                              <span
                                className={`inline-flex items-center gap-1 font-semibold ${
                                  officialCheckedCount === teamOfficialIds.length
                                    ? 'text-emerald-700'
                                    : officialCheckedCount > 0
                                    ? 'text-sky-700'
                                    : 'text-slate-400'
                                }`}
                                title="Số VĐV chính thức đã tick kiểm tra (lưu trong cookie máy này)"
                              >
                                <Check className="w-3 h-3" />
                                Check {officialCheckedCount}/{teamOfficialIds.length}
                              </span>
                            )}
                          </div>
                          {hasNote && (
                            <div
                              className="mt-1 flex items-center gap-1 text-[11px] text-amber-800 bg-amber-50 border border-amber-200/80 rounded px-1.5 py-0.5 max-w-[340px]"
                              title={teamNote}
                            >
                              <StickyNote className="w-3 h-3 text-amber-600 shrink-0" />
                              <span className="truncate">{teamNote}</span>
                            </div>
                          )}
                        </td>

                        <td className="py-3.5 px-3 text-center font-bold text-emerald-700 tabular-nums">
                          {row.finished_count}
                        </td>

                        <td
                          className={`py-3.5 px-3 text-center font-bold tabular-nums ${
                            row.dnf_count > 0 ? 'text-amber-700' : 'text-slate-300'
                          }`}
                        >
                          {row.dnf_count}
                        </td>

                        <td
                          className={`py-3.5 px-3 text-center font-bold tabular-nums ${
                            dnsDnqCount > 0 ? 'text-rose-600' : 'text-slate-300'
                          }`}
                        >
                          {dnsDnqCount}
                        </td>

                        <td
                          className={`py-3.5 px-3 text-center font-semibold tabular-nums ${
                            row.pending_count > 0 ? 'text-slate-600' : 'text-slate-300'
                          }`}
                        >
                          {row.pending_count}
                        </td>

                        <td className="py-3.5 px-4 text-right font-mono text-xs font-bold text-slate-700 tabular-nums whitespace-nowrap">
                          {formatSecondsToTime(row.total_chiptime_seconds)}
                        </td>

                        <td className="py-3.5 px-4 text-right tabular-nums whitespace-nowrap">
                          <div className="text-base font-black text-slate-900">
                            {row.total_points}
                          </div>
                          {row.dnf_count > 0 && (
                            <div className="text-[10px] font-semibold text-amber-700">
                              {row.raw_points} − {row.dnf_count * 10} phạt DNF
                            </div>
                          )}
                        </td>

                        <td className="py-3.5 px-4 text-center whitespace-nowrap">
                          {row.is_disqualified ? (
                            <span
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold"
                              title={getDisqualificationReason(row)}
                            >
                              <Ban className="w-3 h-3" />
                              {getDisqualificationReason(row)}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-bold">
                              <CheckCircle2 className="w-3 h-3" />
                              Hợp lệ
                            </span>
                          )}
                        </td>

                        <td className="py-3.5 px-3 text-center text-slate-400">
                          {isExpanded ? (
                            <ChevronUp className="w-4 h-4 mx-auto" />
                          ) : (
                            <ChevronDown className="w-4 h-4 mx-auto" />
                          )}
                        </td>
                      </tr>

                      {/* Expanded 15 Official Members Breakdown */}
                      {isExpanded && (
                        <tr className="bg-slate-50/90">
                          <td colSpan={10} className="p-4 sm:p-5 border-t border-slate-200/70">
                            <div className="space-y-4">
                              {/* Ghi chú trọng tài cho cả nhóm (lưu cookie từng máy) */}
                              <div className="bg-amber-50/70 rounded-xl border border-amber-200/90 p-3.5 space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <label
                                    htmlFor={`referee-note-${row.team_id}`}
                                    className="text-xs font-black text-amber-900 flex items-center gap-1.5"
                                  >
                                    <StickyNote className="w-3.5 h-3.5 text-amber-600" />
                                    <span>Ghi chú trọng tài cho nhóm</span>
                                  </label>
                                  <div className="flex items-center gap-2.5 text-[11px]">
                                    <span
                                      className={`font-medium transition ${
                                        savedNoteTeamId === row.team_id
                                          ? 'text-emerald-700 font-bold'
                                          : 'text-amber-700/80'
                                      }`}
                                    >
                                      {savedNoteTeamId === row.team_id
                                        ? '✓ Đã lưu vào cookie máy này'
                                        : 'Tự lưu vào cookie máy này'}
                                    </span>
                                    {hasNote && (
                                      <button
                                        type="button"
                                        onClick={() => handleClearTeamNote(row.team_id)}
                                        className="inline-flex items-center gap-1 text-rose-600 hover:text-rose-700 font-semibold cursor-pointer"
                                      >
                                        <X className="w-3 h-3" />
                                        Xóa ghi chú
                                      </button>
                                    )}
                                  </div>
                                </div>
                                <textarea
                                  id={`referee-note-${row.team_id}`}
                                  rows={2}
                                  value={teamNote}
                                  onChange={(e) => handleTeamNoteChange(row.team_id, e.target.value)}
                                  onBlur={() => handleFlushTeamNote(row.team_id)}
                                  placeholder="Nhập ghi chú kiểm tra của trọng tài cho nhóm này (VD: đã xác minh BIB, ảnh, khiếu nại, lưu ý DNF/DNS...)"
                                  className="w-full rounded-lg border border-amber-200 bg-white px-3 py-2 text-xs text-slate-800 placeholder:text-slate-400 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 outline-none resize-y"
                                />
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-3">
                                  <h4 className="text-xs font-black uppercase tracking-wider text-slate-700">
                                    Chi tiết {bucket.official.length} VĐV Chính thức — {row.team_name}
                                  </h4>
                                  <div className="flex items-center gap-2 text-[11px] tabular-nums">
                                    <span
                                      className={`px-2 py-0.5 rounded font-bold border ${
                                        allTeamChecked
                                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                          : 'bg-white text-slate-600 border-slate-200'
                                      }`}
                                    >
                                      Đã check: {totalCheckedCount}/{teamAllIds.length}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => setTeamMembersChecked(teamAllIds, true)}
                                      className="text-emerald-700 hover:text-emerald-800 font-semibold cursor-pointer"
                                    >
                                      Chọn tất cả
                                    </button>
                                    {totalCheckedCount > 0 && (
                                      <button
                                        type="button"
                                        onClick={() => setTeamMembersChecked(teamAllIds, false)}
                                        className="text-slate-500 hover:text-rose-600 font-semibold cursor-pointer"
                                      >
                                        Bỏ chọn
                                      </button>
                                    )}
                                  </div>
                                </div>
                                <span className="text-xs text-slate-500 tabular-nums">
                                  Điểm gốc: <strong>{row.raw_points}</strong>
                                  {row.dnf_count > 0 && (
                                    <>
                                      {' '}
                                      · Trừ phạt DNF: <strong>−{row.dnf_count * 10}</strong>
                                    </>
                                  )}{' '}
                                  · Tổng điểm: <strong>{row.total_points}</strong> · Tổng thời gian:{' '}
                                  <strong>{formatSecondsToTime(row.total_chiptime_seconds)}</strong>
                                </span>
                              </div>

                              <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
                                <table className="w-full text-left border-collapse text-xs">
                                  <thead>
                                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                                      <th className="py-2.5 px-3 w-12 text-center">Check</th>
                                      <th className="py-2.5 px-3 w-10 text-center">#</th>
                                      <th className="py-2.5 px-3 min-w-[200px]">Họ Tên</th>
                                      <th className="py-2.5 px-3 text-center">Giới tính</th>
                                      <th className="py-2.5 px-3 text-center">BIB</th>
                                      <th className="py-2.5 px-3 text-right">ChipTime</th>
                                      <th className="py-2.5 px-3 text-center">Trạng thái</th>
                                      <th className="py-2.5 px-3 text-right">Điểm</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {bucket.official.map((entry, idx) => {
                                      const gender = parseGender(entry.member.gender);
                                      const isChecked = checkedMemberIds.has(entry.member.id);
                                      return (
                                        <tr
                                          key={entry.member.id}
                                          className={
                                            isChecked
                                              ? 'bg-emerald-50/55 hover:bg-emerald-50/80 transition'
                                              : 'hover:bg-slate-50 transition'
                                          }
                                        >
                                          <td
                                            className="py-2.5 px-3 text-center cursor-pointer"
                                            onClick={() => toggleMemberCheck(entry.member.id)}
                                          >
                                            <input
                                              type="checkbox"
                                              checked={isChecked}
                                              onChange={(e) => {
                                                e.stopPropagation();
                                                toggleMemberCheck(entry.member.id);
                                              }}
                                              onClick={(e) => e.stopPropagation()}
                                              aria-label={`Đánh dấu kiểm tra ${entry.member.full_name}`}
                                              className="w-4 h-4 rounded border-slate-300 text-emerald-600 accent-emerald-600 focus:ring-emerald-500 cursor-pointer align-middle"
                                            />
                                          </td>
                                          <td className="py-2.5 px-3 text-center text-slate-400 font-semibold tabular-nums">
                                            {idx + 1}
                                          </td>
                                          <td className="py-2.5 px-3 font-semibold text-slate-900">
                                            {entry.member.full_name}
                                          </td>
                                          <td className="py-2.5 px-3 text-center">
                                            <span
                                              className={`font-semibold ${
                                                gender === 'Nữ' ? 'text-rose-600' : 'text-sky-700'
                                              }`}
                                            >
                                              {gender}
                                            </span>
                                          </td>
                                          <td className="py-2.5 px-3 text-center font-mono font-bold text-slate-700 tabular-nums">
                                            {entry.bib || '—'}
                                          </td>
                                          <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-800 tabular-nums">
                                            {entry.chiptime}
                                          </td>
                                          <td className="py-2.5 px-3 text-center">
                                            {getStatusBadge(entry.status)}
                                          </td>
                                          <td
                                            className={`py-2.5 px-3 text-right font-black tabular-nums ${
                                              entry.points > 0 ? 'text-[#9f224e]' : 'text-slate-400'
                                            }`}
                                          >
                                            {entry.points}
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>

                              {/* Optional Reserve Runners (not scored) */}
                              {bucket.reserve.length > 0 && (
                                <div className="space-y-2 pt-1">
                                  <div className="flex items-center gap-2 text-xs font-bold text-slate-500">
                                    <span>Dự bị — không tính điểm ({bucket.reserve.length})</span>
                                  </div>
                                  <div className="bg-white/70 rounded-xl border border-dashed border-slate-300 overflow-x-auto">
                                    <table className="w-full text-left border-collapse text-xs">
                                      <tbody className="divide-y divide-slate-100">
                                        {bucket.reserve.map((entry, idx) => {
                                          const gender = parseGender(entry.member.gender);
                                          const isChecked = checkedMemberIds.has(entry.member.id);
                                          return (
                                            <tr
                                              key={entry.member.id}
                                              className={
                                                isChecked
                                                  ? 'bg-emerald-50/50 text-slate-700 transition'
                                                  : 'text-slate-500 hover:bg-slate-50/60 transition'
                                              }
                                            >
                                              <td
                                                className="py-2 px-3 w-12 text-center cursor-pointer"
                                                onClick={() => toggleMemberCheck(entry.member.id)}
                                              >
                                                <input
                                                  type="checkbox"
                                                  checked={isChecked}
                                                  onChange={(e) => {
                                                    e.stopPropagation();
                                                    toggleMemberCheck(entry.member.id);
                                                  }}
                                                  onClick={(e) => e.stopPropagation()}
                                                  aria-label={`Đánh dấu kiểm tra ${entry.member.full_name}`}
                                                  className="w-4 h-4 rounded border-slate-300 text-emerald-600 accent-emerald-600 focus:ring-emerald-500 cursor-pointer align-middle"
                                                />
                                              </td>
                                              <td className="py-2 px-3 w-10 text-center tabular-nums">
                                                DB{idx + 1}
                                              </td>
                                              <td className="py-2 px-3 min-w-[200px] font-medium text-slate-700">
                                                {entry.member.full_name}
                                              </td>
                                              <td className="py-2 px-3 text-center">{gender}</td>
                                              <td className="py-2 px-3 text-center font-mono tabular-nums">
                                                {entry.bib || '—'}
                                              </td>
                                              <td className="py-2 px-3 text-right font-mono tabular-nums">
                                                {entry.chiptime}
                                              </td>
                                              <td className="py-2 px-3 text-center">
                                                {getStatusBadge(entry.status)}
                                              </td>
                                              <td className="py-2 px-3 text-right text-slate-400 italic">
                                                Không tính
                                              </td>
                                            </tr>
                                          );
                                        })}
                                      </tbody>
                                    </table>
                                  </div>
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
