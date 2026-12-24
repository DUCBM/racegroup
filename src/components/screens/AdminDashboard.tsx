import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Team, TeamMember, TeamCategory, FeatureFlags } from '../../types';
import {
  fetchGoogleSheetRunners,
  validateMemberWithSheet,
  SheetRunner,
} from '../../lib/googleSheets';
import * as XLSX from 'xlsx';
import {
  calculateQuota,
  canSwitchRole,
  countMembersWithPhoto,
  hasFullOfficialSquad,
  isTeamCompleted,
  parseGender,
} from '../../utils/rules';
import {
  ShieldAlert,
  Search,
  Filter,
  RefreshCw,
  Download,
  AlertTriangle,
  CheckCircle2,
  Users,
  ChevronDown,
  ChevronUp,
  HelpCircle,
  ArrowLeft,
  Flame,
  Phone,
  Mail,
  KeyRound,
  IdCard,
  LogOut,
  ShieldCheck,
  Loader2,
  Trash2,
  X,
  Image as ImageIcon,
  ExternalLink,
  Upload,
  FileSpreadsheet,
  SlidersHorizontal,
  Trophy,
  ArrowUp,
  ArrowDown,
  ArrowLeftRight,
} from 'lucide-react';
import { getSupabaseClient } from '../../lib/supabase';
import { api } from '../../lib/database';
import { getDriveThumbnailUrl } from '../../lib/googleDrive';
import { AdminLogin } from './AdminLogin';
import { AdminRankingTab } from './AdminRankingTab';

interface AdminDashboardProps {
  teams: Team[];
  members: TeamMember[];
  featureFlags: FeatureFlags;
  onFeatureFlagsUpdated: (flags: FeatureFlags) => void;
  onBackToHome: () => void;
  onRefreshData: () => Promise<void> | void;
}

export function AdminDashboard({
  teams,
  members,
  featureFlags,
  onFeatureFlagsUpdated,
  onBackToHome,
  onRefreshData,
}: AdminDashboardProps) {
  // Supabase Auth session state
  const [adminUser, setAdminUser] = useState<any | null>(null);
  const [authChecking, setAuthChecking] = useState(true);

  // Google Sheets state
  const [sheetRunners, setSheetRunners] = useState<Map<string, SheetRunner>>(new Map());
  const [loadingSheet, setLoadingSheet] = useState(true);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [sheetRowCount, setSheetRowCount] = useState<number>(0);
  const [lastSyncTime, setLastSyncTime] = useState<Date | null>(null);

  // Active Admin Tab: 'teams' (existing management) | 'ranking' (live race ranking)
  const [activeAdminTab, setActiveAdminTab] = useState<'teams' | 'ranking'>('teams');

  // Search & Filter state
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<'all' | TeamCategory>('all');
  const [selectedStatus, setSelectedStatus] = useState<'all' | 'completed' | 'recruiting'>('all');
  const [selectedWarningFilter, setSelectedWarningFilter] = useState<'all' | 'warnings_only' | 'matched_only'>('all');

  // Expanded teams state
  const [expandedTeamIds, setExpandedTeamIds] = useState<Set<string>>(new Set());

  // Modal for runner details
  const [selectedRunnerDetail, setSelectedRunnerDetail] = useState<{
    member: TeamMember;
    sheetRunner?: SheetRunner;
    teamName: string;
    teamCategory: TeamCategory;
    warnings: string[];
  } | null>(null);

  // Admin Delete Team / Member modals & feedback
  const [teamToDelete, setTeamToDelete] = useState<{
    id: string;
    name: string;
    category: TeamCategory;
    memberCount: number;
  } | null>(null);
  const [memberToDelete, setMemberToDelete] = useState<{
    teamId: string;
    teamName: string;
    teamCaptainId: string;
    member: TeamMember;
  } | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [showSecondConfirm, setShowSecondConfirm] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Optional .xls/.xlsx email lookup state (user_id -> email)
  const [emailMap, setEmailMap] = useState<Map<string, string>>(new Map());
  const [emailFileName, setEmailFileName] = useState<string | null>(null);
  const emailFileInputRef = useRef<HTMLInputElement | null>(null);

  // Feature flags ON/OFF control state
  const [savingFlagKey, setSavingFlagKey] = useState<keyof Omit<FeatureFlags, 'updated_at'> | null>(null);

  // Admin role switch / 1-1 swap state
  const [switchingMemberId, setSwitchingMemberId] = useState<string | null>(null);
  const [swapModal, setSwapModal] = useState<{
    teamId: string;
    teamName: string;
    sourceMember: TeamMember;
    candidates: TeamMember[];
    targetRole: 'official' | 'reserve';
  } | null>(null);

  // Load Google Sheet TSV
  const loadSheetData = async (force = false) => {
    try {
      setLoadingSheet(true);
      setSheetError(null);
      const result = await fetchGoogleSheetRunners(force);
      setSheetRunners(result.runners);
      setSheetRowCount(result.totalRows);
      setLastSyncTime(result.lastUpdated);
    } catch (err: any) {
      console.error('Lỗi tải dữ liệu BTC:', err);
      setSheetError(err.message || 'Không thể kết nối tới dữ liệu đăng ký BTC');
    } finally {
      setLoadingSheet(false);
    }
  };

  useEffect(() => {
    // Check Supabase Auth session
    const supabase = getSupabaseClient();
    if (!supabase) {
      setAuthChecking(false);
      return;
    }

    supabase.auth.getSession().then(({ data: { session } }) => {
      setAdminUser(session?.user || null);
      setAuthChecking(false);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setAdminUser(session?.user || null);
    });

    loadSheetData();

    return () => {
      subscription.unsubscribe();
    };
  }, []);

  const handleSignOut = async () => {
    const supabase = getSupabaseClient();
    if (supabase) {
      await supabase.auth.signOut();
    }
    setAdminUser(null);
  };

  const handleConfirmDeleteTeam = async () => {
    if (!teamToDelete) return;
    setDeleteLoading(true);
    setDeleteError(null);
    setActionFeedback(null);
    try {
      await api.deleteTeam(teamToDelete.id);
      await onRefreshData();
      setActionFeedback({
        type: 'success',
        message: `Đã xóa vĩnh viễn nhóm "${teamToDelete.name}" (${teamToDelete.category}) và ${teamToDelete.memberCount} thành viên khỏi Supabase.`,
      });
      setShowSecondConfirm(false);
      setTeamToDelete(null);
    } catch (err: any) {
      const msg = err?.message || 'Không thể xóa nhóm. Vui lòng thử lại.';
      setShowSecondConfirm(false);
      setDeleteError(msg);
      setActionFeedback({
        type: 'error',
        message: msg,
      });
    } finally {
      setDeleteLoading(false);
    }
  };

  const handleConfirmDeleteMember = async () => {
    if (!memberToDelete) return;
    setDeleteLoading(true);
    setDeleteError(null);
    setActionFeedback(null);
    try {
      await api.kickMember(memberToDelete.teamId, memberToDelete.member.id);
      await onRefreshData();
      setActionFeedback({
        type: 'success',
        message: `Đã xóa VĐV "${memberToDelete.member.full_name}" (ID: ${memberToDelete.member.user_id || '---'}) khỏi nhóm "${memberToDelete.teamName}".`,
      });
      setShowSecondConfirm(false);
      setMemberToDelete(null);
    } catch (err: any) {
      const msg = err?.message || 'Không thể xóa thành viên. Vui lòng thử lại.';
      setShowSecondConfirm(false);
      setDeleteError(msg);
      setActionFeedback({
        type: 'error',
        message: msg,
      });
    } finally {
      setDeleteLoading(false);
    }
  };

  // Compute team members lookup & analysis
  const teamsWithMembers = useMemo(() => {
    return teams.map((team) => {
      const teamMems = members.filter((m) => m.team_id === team.id);
      const quota = calculateQuota(teamMems);
      const photoCount = countMembersWithPhoto(teamMems);
      const fullOfficial = hasFullOfficialSquad(teamMems);
      const teamCompleted = isTeamCompleted(teamMems);

      // Validate each member against sheet data
      const analyzedMembers = teamMems.map((member) => {
        const validation = validateMemberWithSheet(member, sheetRunners, team.category);
        return {
          ...member,
          validation,
        };
      });

      // Sắp xếp lại: Chính thức lên đầu, dự bị xuống cuối cùng
      analyzedMembers.sort((a, b) => {
        if (a.role === 'official' && b.role !== 'official') return -1;
        if (a.role !== 'official' && b.role === 'official') return 1;
        if (a.gender !== b.gender) {
          return a.gender === 'Nam' ? -1 : 1;
        }
        return new Date(a.joined_at).getTime() - new Date(b.joined_at).getTime();
      });

      const warningCount = analyzedMembers.filter(
        (m) => m.validation.status !== 'matched'
      ).length;

      return {
        ...team,
        members: analyzedMembers,
        quota,
        photoCount,
        fullOfficial,
        isCompleted: teamCompleted,
        warningCount,
      };
    });
  }, [teams, members, sheetRunners]);

  // Expand / Collapse all
  const handleToggleExpandAll = () => {
    if (expandedTeamIds.size === teamsWithMembers.length) {
      setExpandedTeamIds(new Set());
    } else {
      setExpandedTeamIds(new Set(teamsWithMembers.map((t) => t.id)));
    }
  };

  const handleToggleTeam = (teamId: string) => {
    const next = new Set(expandedTeamIds);
    if (next.has(teamId)) next.delete(teamId);
    else next.add(teamId);
    setExpandedTeamIds(next);
  };

  // Filtered teams list
  const filteredTeams = useMemo(() => {
    return teamsWithMembers.filter((team) => {
      // Category filter
      if (selectedCategory !== 'all' && team.category !== selectedCategory) {
        return false;
      }

      // Status filter
      if (selectedStatus === 'completed' && !team.isCompleted) return false;
      if (selectedStatus === 'recruiting' && team.isCompleted) return false;

      // Warning filter
      if (selectedWarningFilter === 'warnings_only' && team.warningCount === 0) return false;
      if (selectedWarningFilter === 'matched_only' && team.warningCount > 0) return false;

      // Search term
      if (searchTerm.trim()) {
        const query = searchTerm.toLowerCase().trim();
        const matchTeamName = team.name.toLowerCase().includes(query);
        const matchCaptain = team.captain_name.toLowerCase().includes(query);
        const matchPhone = team.captain_phone.includes(query);
        const matchPasscode = team.passcode.toLowerCase().includes(query);

        const matchMember = team.members.some((m) => {
          const nameMatch = m.full_name.toLowerCase().includes(query);
          const userMatch = (m.user_id || '').toLowerCase().includes(query);
          const bibMatch = (m.bib_number || '').toLowerCase().includes(query);
          const sheetMatch = m.validation.sheetRunner
            ? m.validation.sheetRunner.fullName.toLowerCase().includes(query) ||
              m.validation.sheetRunner.cccd.includes(query) ||
              m.validation.sheetRunner.phone.includes(query) ||
              m.validation.sheetRunner.bibNumber.includes(query)
            : false;

          return nameMatch || userMatch || bibMatch || sheetMatch;
        });

        if (!matchTeamName && !matchCaptain && !matchPhone && !matchPasscode && !matchMember) {
          return false;
        }
      }

      return true;
    });
  }, [teamsWithMembers, selectedCategory, selectedStatus, selectedWarningFilter, searchTerm]);

  // Overall Statistics
  const stats = useMemo(() => {
    const totalTeams = teams.length;
    const teams42km = teams.filter((t) => t.category === '42km').length;
    const teams21km = teams.filter((t) => t.category === '21km').length;
    const totalMembers = members.length;

    let totalWarnings = 0;
    let totalMatched = 0;
    let totalNotFound = 0;

    teamsWithMembers.forEach((t) => {
      t.members.forEach((m) => {
        if (m.validation.status === 'matched') totalMatched++;
        else if (m.validation.status === 'not_found') totalNotFound++;
        else totalWarnings++;
      });
    });

    const completedTeams = teamsWithMembers.filter((t) => t.isCompleted).length;

    return {
      totalTeams,
      teams42km,
      teams21km,
      totalMembers,
      completedTeams,
      totalWarnings,
      totalMatched,
      totalNotFound,
    };
  }, [teams, members, teamsWithMembers]);

  const normalizeLookupUserId = (val: unknown): string => {
    const raw = String(val ?? '').trim();
    if (!raw) return '';
    return raw.endsWith('.0') && /^\d+\.0$/.test(raw) ? raw.slice(0, -2) : raw;
  };

  const handleUploadEmailFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const firstSheetName = workbook.SheetNames[0];
      if (!firstSheetName) {
        setActionFeedback({
          type: 'error',
          message: `File "${file.name}" không có sheet dữ liệu nào.`,
        });
        return;
      }

      const worksheet = workbook.Sheets[firstSheetName];
      const rows = XLSX.utils.sheet_to_json<unknown[]>(worksheet, { header: 1, defval: '' });
      if (!rows || rows.length === 0) {
        setActionFeedback({
          type: 'error',
          message: `File "${file.name}" đang trống.`,
        });
        return;
      }

      const normalizeHeader = (h: unknown) =>
        String(h ?? '')
          .trim()
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/[\s_-]+/g, '');

      let headerRowIndex = -1;
      let userIdColIdx = -1;
      let emailColIdx = -1;

      const scanLimit = Math.min(rows.length, 10);
      for (let r = 0; r < scanLimit; r++) {
        const row = rows[r];
        if (!Array.isArray(row)) continue;

        let foundUserIdx = -1;
        let foundEmailIdx = -1;

        row.forEach((cell, idx) => {
          const norm = normalizeHeader(cell);
          if (foundUserIdx === -1 && (norm === 'userid' || norm === 'manguoidung' || norm === 'mavdv')) {
            foundUserIdx = idx;
          } else if (foundUserIdx === -1 && norm === 'id') {
            foundUserIdx = idx;
          }
          if (foundEmailIdx === -1 && (norm === 'email' || norm === 'mail' || norm === 'diachiemail')) {
            foundEmailIdx = idx;
          }
        });

        if (foundUserIdx !== -1 && foundEmailIdx !== -1) {
          headerRowIndex = r;
          userIdColIdx = foundUserIdx;
          emailColIdx = foundEmailIdx;
          break;
        }
      }

      // Fallback nếu file không có dòng tiêu đề mà chỉ gồm 2 cột [user_id, email]
      let startDataRow = headerRowIndex + 1;
      if (headerRowIndex === -1) {
        const firstRow = rows[0];
        if (Array.isArray(firstRow) && firstRow.length >= 2) {
          const col0 = normalizeLookupUserId(firstRow[0]);
          const col1 = String(firstRow[1] ?? '').trim();
          if (col0 && col1.includes('@')) {
            userIdColIdx = 0;
            emailColIdx = 1;
            startDataRow = 0;
          }
        }
      }

      if (userIdColIdx === -1 || emailColIdx === -1) {
        setActionFeedback({
          type: 'error',
          message: `Không tìm thấy cột "user_id" và "email" trong file "${file.name}". Vui lòng kiểm tra lại dòng tiêu đề.`,
        });
        return;
      }

      const nextMap = new Map<string, string>();
      for (let r = startDataRow; r < rows.length; r++) {
        const row = rows[r];
        if (!Array.isArray(row)) continue;
        const uid = normalizeLookupUserId(row[userIdColIdx]);
        const email = String(row[emailColIdx] ?? '').trim();
        if (uid && email) {
          nextMap.set(uid, email);
        }
      }

      if (nextMap.size === 0) {
        setActionFeedback({
          type: 'error',
          message: `File "${file.name}" có cột user_id & email nhưng không có dòng dữ liệu hợp lệ nào.`,
        });
        return;
      }

      setEmailMap(nextMap);
      setEmailFileName(file.name);
      setActionFeedback({
        type: 'success',
        message: `Đã nạp file "${file.name}" (${nextMap.size.toLocaleString('vi-VN')} email). Bấm "Xuất Excel VĐV" để xuất kèm cột Email.`,
      });
    } catch (err: any) {
      console.error('Lỗi đọc file Excel email:', err);
      setActionFeedback({
        type: 'error',
        message: `Không thể đọc file "${file.name}". Vui lòng dùng file .xls, .xlsx hoặc .csv hợp lệ.`,
      });
    }
  };

  const handleClearEmailFile = () => {
    setEmailMap(new Map());
    setEmailFileName(null);
    setActionFeedback({
      type: 'success',
      message: 'Đã gỡ file Email. Nút "Xuất Excel VĐV" sẽ xuất không kèm cột Email.',
    });
  };

  const FEATURE_TOGGLE_ITEMS: {
    key: keyof Omit<FeatureFlags, 'updated_at'>;
    label: string;
    desc: string;
    group: string;
  }[] = [
    {
      key: 'allow_create_team',
      label: 'Tạo nhóm',
      desc: 'Nút & màn hình Tạo nhóm mới',
      group: 'Điều hướng chính',
    },
    {
      key: 'allow_join_team',
      label: 'Tham gia nhóm',
      desc: 'Nút Tham gia / Thêm VĐV vào nhóm',
      group: 'Điều hướng chính',
    },
    {
      key: 'allow_kick_member',
      label: 'Loại VĐV',
      desc: 'Cột & nút Loại VĐV trong bảng đội',
      group: 'Bảng danh sách VĐV',
    },
    {
      key: 'allow_switch_role',
      label: 'Nâng / Hạ vai trò',
      desc: 'Cho phép Đội trưởng Nâng/Hạ vai trò',
      group: 'Bảng danh sách VĐV',
    },
  ];

  const handleSwitchMemberRole = async (
    team: { id: string; name: string; members: TeamMember[] },
    member: TeamMember
  ) => {
    const check = canSwitchRole(member, team.members);
    if (!check.canSwitch) {
      setActionFeedback({
        type: 'error',
        message: check.error || 'Không thể chuyển đổi vai trò do giới hạn đội hình.',
      });
      return;
    }

    if (check.requiresSwap) {
      setSwapModal({
        teamId: team.id,
        teamName: team.name,
        sourceMember: member,
        candidates: check.swapCandidates,
        targetRole: check.targetRole,
      });
      return;
    }

    try {
      setSwitchingMemberId(member.id);
      setActionFeedback(null);
      const updated = await api.toggleMemberRole(team.id, member.id);
      await onRefreshData();
      setActionFeedback({
        type: 'success',
        message: `Đã chuyển "${member.full_name}" (đội ${team.name}) sang ${
          updated.role === 'official' ? 'Chính thức' : 'Dự bị'
        }.`,
      });
    } catch (err: any) {
      setActionFeedback({
        type: 'error',
        message: err?.message || 'Không thể cập nhật vai trò thành viên.',
      });
    } finally {
      setSwitchingMemberId(null);
    }
  };

  const handleConfirmSwapRole = async (targetMember: TeamMember) => {
    if (!swapModal || switchingMemberId) return;
    const { teamId, teamName, sourceMember, targetRole } = swapModal;
    try {
      setSwitchingMemberId(sourceMember.id);
      setActionFeedback(null);
      await api.swapMemberRoles(teamId, sourceMember.id, targetMember.id);
      setSwapModal(null);
      await onRefreshData();
      setActionFeedback({
        type: 'success',
        message: `Đã hoán đổi vai trò 1–1 (đội ${teamName}): "${sourceMember.full_name}" → ${
          targetRole === 'official' ? 'Chính thức' : 'Dự bị'
        }, "${targetMember.full_name}" → ${
          targetRole === 'official' ? 'Dự bị' : 'Chính thức'
        }.`,
      });
    } catch (err: any) {
      setActionFeedback({
        type: 'error',
        message: err?.message || 'Không thể hoán đổi vai trò 1–1.',
      });
    } finally {
      setSwitchingMemberId(null);
    }
  };

  const handleToggleFeatureFlag = async (
    key: keyof Omit<FeatureFlags, 'updated_at'>,
    label: string
  ) => {
    if (savingFlagKey) return;
    const nextValue = !featureFlags[key];
    setSavingFlagKey(key);
    try {
      const updated = await api.updateFeatureFlags({ [key]: nextValue });
      onFeatureFlagsUpdated(updated);
      setActionFeedback({
        type: 'success',
        message: `Đã ${nextValue ? 'BẬT (ON)' : 'TẮT (OFF)'} tính năng "${label}" trên toàn hệ thống.`,
      });
    } catch (err: any) {
      setActionFeedback({
        type: 'error',
        message: err?.message || `Không thể cập nhật trạng thái "${label}".`,
      });
    } finally {
      setSavingFlagKey(null);
    }
  };

  // Export full table to Excel (.xlsx) theo filter Trạng thái
  const handleExportExcel = () => {
    const includeEmailColumn = emailMap.size > 0;

    const headers = [
      'STT',
      'Tên Đội',
      'Cự Ly Đội',
      'Trạng Thái Đội',
      'Tên Đội Trưởng',
      'USER ID',
      'Vai Trò',
      'Chức Danh',
      'Họ Tên',
      'Giới Tính',
      'Cự Ly',
      'Số BIB',
      'CCCD',
      'Năm Sinh',
      'SĐT VĐV',
      ...(includeEmailColumn ? ['Email'] : []),
      'PEN',
      'Link Ảnh CCCD / Passport',
      'Trạng Thái Đối Chiếu',
      'Ghi Chú Cảnh Báo',
    ];

    const dataRows: (string | number)[][] = [headers];
    let count = 1;

    // Xuất theo filter trạng thái (sử dụng filteredTeams)
    filteredTeams.forEach((team) => {
      const reserveSuffix = team.quota.reserveCount > 0 ? ` + ${team.quota.reserveCount} DB` : '';
      const teamStatusLabel = team.isCompleted
        ? `Hoàn thành (15/15 CT${reserveSuffix} & đủ ảnh)`
        : team.fullOfficial
        ? `Đủ 15/15 CT${reserveSuffix} - Thiếu ảnh (${team.photoCount}/${team.quota.total})`
        : team.photoCount < team.quota.total
        ? `Đang tuyển (${team.quota.officialCount}/15 CT${reserveSuffix} - Thiếu ảnh ${team.photoCount}/${team.quota.total})`
        : `Đang tuyển (${team.quota.officialCount}/15 CT${reserveSuffix} - Đủ ảnh ${team.photoCount}/${team.quota.total})`;

      const teamUserId = String(team.user_id || '').trim();
      const cleanCaptainName = (team.captain_name || '').trim().toLowerCase();

      team.members.forEach((m) => {
        const sheet = m.validation.sheetRunner;
        const statusLabel =
          m.validation.status === 'matched'
            ? 'Khớp dữ liệu'
            : m.validation.status === 'distance_mismatch'
            ? 'LỆCH CỰ LY'
            : m.validation.status === 'gender_mismatch'
            ? 'LỆCH GIỚI TÍNH'
            : 'Chưa có trong dữ liệu BTC';

        const memberUserId = String(m.user_id || '').trim();
        const cleanMemberName = m.full_name.replace(/\s*\(Đội trưởng\)\s*/i, '').trim().toLowerCase();
        const isCaptain =
          (teamUserId && memberUserId && teamUserId === memberUserId) ||
          m.full_name.includes('(Đội trưởng)') ||
          (cleanCaptainName !== '' && cleanMemberName === cleanCaptainName);

        const titleLabel = isCaptain
          ? 'Trưởng nhóm'
          : m.role === 'official'
          ? 'Thành viên'
          : 'Dự bị';

        const normalizedMemberUid = normalizeLookupUserId(m.user_id);
        const normalizedSheetUid = normalizeLookupUserId(sheet?.userId);
        const mappedEmail = includeEmailColumn
          ? (normalizedMemberUid && emailMap.get(normalizedMemberUid)) ||
            (normalizedSheetUid && emailMap.get(normalizedSheetUid)) ||
            ''
          : '';

        dataRows.push([
          count++,
          team.name,
          team.category,
          teamStatusLabel,
          team.captain_name,
          m.user_id || sheet?.userId || '',
          m.role === 'official' ? 'Chính thức' : 'Dự bị',
          titleLabel,
          sheet?.fullName || m.full_name || '',
          sheet?.gender || m.gender || '',
          sheet?.distance || team.category,
          sheet?.bibNumber || m.bib_number || '',
          sheet?.cccd || '',
          sheet?.birthYear || '',
          sheet?.phone || '',
          ...(includeEmailColumn ? [mappedEmail] : []),
          sheet?.pen || '',
          m.photo_url || '',
          statusLabel,
          m.validation.warnings.join('; '),
        ]);
      });
    });

    const ws = XLSX.utils.aoa_to_sheet(dataRows);

    // Căn chỉnh độ rộng cột chuẩn Excel
    ws['!cols'] = [
      { wch: 6 },  // STT
      { wch: 28 }, // Tên Đội
      { wch: 12 }, // Cự Ly Đội
      { wch: 38 }, // Trạng Thái Đội
      { wch: 24 }, // Tên Đội Trưởng
      { wch: 14 }, // USER ID
      { wch: 14 }, // Vai Trò
      { wch: 16 }, // Chức Danh
      { wch: 26 }, // Họ Tên
      { wch: 10 }, // Giới Tính
      { wch: 10 }, // Cự Ly
      { wch: 12 }, // Số BIB
      { wch: 18 }, // CCCD
      { wch: 14 }, // Năm Sinh
      { wch: 14 }, // SĐT VĐV
      ...(includeEmailColumn ? [{ wch: 30 }] : []), // Email (nếu có file .xls)
      { wch: 10 }, // PEN
      { wch: 42 }, // Link Ảnh Cá Nhân
      { wch: 24 }, // Trạng Thái Đối Chiếu
      { wch: 35 }, // Ghi Chú Cảnh Báo
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Danh Sách Đồng Đội');

    // Tên file theo bộ lọc trạng thái
    const statusText =
      selectedStatus === 'completed'
        ? '_Hoan_Thanh_15CT'
        : selectedStatus === 'recruiting'
        ? '_Chua_Hoan_Thanh'
        : '_Tat_Ca';

    const dateStr = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(wb, `VM_Danh_Sach_Dong_Doi${statusText}_${dateStr}.xlsx`);
  };

  // 1. Loading check auth
  if (authChecking) {
    return (
      <div className="min-h-[70vh] flex flex-col items-center justify-center p-6 text-center">
        <div className="w-14 h-14 rounded-2xl bg-slate-900 border border-slate-800 text-[#9f224e] flex items-center justify-center mb-4 shadow-2xl">
          <Loader2 className="w-7 h-7 animate-spin" />
        </div>
        <p className="text-base font-bold text-slate-800">Đang xác thực quyền Quản trị viên...</p>
        <p className="text-xs text-slate-500 mt-1">Hệ thống đang kiểm tra phiên làm việc bảo mật Supabase Auth</p>
      </div>
    );
  }

  // 2. Not logged in -> Show AdminLogin form
  if (!adminUser) {
    return <AdminLogin onSuccess={(user) => setAdminUser(user)} onBackToHome={onBackToHome} />;
  }

  return (
    <div className="space-y-6">
      {/* Top Admin Header */}
      <div className="bg-slate-900 text-white rounded-2xl p-6 shadow-xl border border-slate-800">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full text-xs font-bold uppercase tracking-wider bg-rose-500/20 text-rose-400 border border-rose-500/30 flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />
                Khu vực Quản trị Admin
              </span>
              <span className="text-xs text-slate-400">Đường dẫn bảo mật: /admin</span>
            </div>
            <h1 className="text-2xl font-black tracking-tight text-white flex items-center gap-2">
              <Flame className="w-6 h-6 text-[#9f224e]" />
              Quản Trị Nhóm Đua & Đối Chiếu Dữ Liệu BTC
            </h1>
            <p className="text-sm text-slate-300">
              Kiểm tra thông tin chi tiết từng đội, đối chiếu thời gian thực với dữ liệu đăng ký
              marathon chính thức qua USER ID.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {activeAdminTab === 'teams' && (
              <>
                <button
                  onClick={() => {
                    loadSheetData(true);
                    onRefreshData();
                  }}
                  disabled={loadingSheet}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-2 border border-slate-700 transition disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`w-4 h-4 ${loadingSheet ? 'animate-spin text-[#9f224e]' : ''}`} />
                  {loadingSheet ? 'Đang đồng bộ...' : 'Đồng bộ dữ liệu BTC'}
                </button>

                <input
                  ref={emailFileInputRef}
                  type="file"
                  accept=".xls,.xlsx,.csv"
                  onChange={handleUploadEmailFile}
                  className="hidden"
                />

                {emailFileName ? (
                  <div className="flex items-center rounded-xl bg-amber-500/15 border border-amber-400/40 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => emailFileInputRef.current?.click()}
                      className="px-3 py-2 text-amber-200 hover:bg-amber-500/20 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
                      title={`Đang dùng file "${emailFileName}" (${emailMap.size} email). Bấm để đổi file khác.`}
                    >
                      <FileSpreadsheet className="w-4 h-4 text-amber-300 shrink-0" />
                      <span className="max-w-[140px] truncate">{emailFileName}</span>
                      <span className="text-[10px] bg-amber-500/30 px-1.5 py-0.5 rounded text-amber-100">
                        {emailMap.size}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={handleClearEmailFile}
                      className="px-2 py-2 text-amber-300 hover:text-white hover:bg-amber-500/30 border-l border-amber-400/30 transition cursor-pointer"
                      title="Gỡ file Email (xuất Excel không kèm cột Email)"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => emailFileInputRef.current?.click()}
                    className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 hover:text-amber-200 text-xs font-semibold flex items-center gap-1.5 border border-slate-700 transition cursor-pointer"
                    title="Tùy chọn: Thêm file .xls/.xlsx có cột user_id và email để tự động ghép thêm cột Email khi xuất Excel"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Thêm file .xls Email</span>
                  </button>
                )}

                <button
                  onClick={handleExportExcel}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-2 shadow-lg shadow-emerald-600/20 transition cursor-pointer"
                  title={
                    emailMap.size > 0
                      ? 'Xuất file Excel toàn bộ VĐV (có kèm cột Email từ file đã thêm)'
                      : 'Xuất file Excel toàn bộ VĐV theo bộ lọc hiện tại (không có cột Email)'
                  }
                >
                  <Download className="w-4 h-4" />
                  <span>Xuất Excel VĐV</span>
                  {emailMap.size > 0 && (
                    <span className="text-[10px] bg-amber-400 text-slate-900 px-1.5 py-0.5 rounded font-bold">
                      + Email
                    </span>
                  )}
                  {selectedStatus !== 'all' && (
                    <span className="text-[10px] bg-emerald-800/80 px-1.5 py-0.5 rounded text-white font-normal">
                      {selectedStatus === 'completed' ? 'Hoàn thành' : 'Chưa xong'}
                    </span>
                  )}
                </button>
              </>
            )}

            <div className="hidden sm:flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-800 border border-slate-700 text-slate-300 text-xs">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="truncate max-w-[180px] font-semibold text-slate-200" title={adminUser.email || 'Admin'}>
                {adminUser.email || 'Admin'}
              </span>
            </div>

            <button
              onClick={handleSignOut}
              className="px-3.5 py-2 rounded-xl bg-rose-950/40 hover:bg-rose-900/60 text-rose-300 hover:text-rose-100 text-xs font-semibold flex items-center gap-1.5 border border-rose-800/60 transition cursor-pointer"
              title="Đăng xuất khỏi tài khoản Quản trị"
            >
              <LogOut className="w-4 h-4 text-rose-400" />
              <span>Đăng xuất</span>
            </button>

            <button
              onClick={onBackToHome}
              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-xs font-medium flex items-center gap-1.5 border border-slate-700 transition cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              Về trang chủ
            </button>
          </div>
        </div>
      </div>

      {/* Action Feedback Banner (Delete Team / Member) */}
      {actionFeedback && (
        <div
          className={`p-4 rounded-xl border flex items-center justify-between gap-3 text-xs font-medium shadow-sm ${
            actionFeedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {actionFeedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{actionFeedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionFeedback(null)}
            className="p-1 rounded-lg hover:bg-black/5 transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Admin Primary Tabs: Quản lý đội vs Bảng xếp hạng */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200">
        <button
          type="button"
          onClick={() => setActiveAdminTab('teams')}
          className={`px-4 py-3 text-sm font-black flex items-center gap-2 border-b-2 transition cursor-pointer -mb-px ${
            activeAdminTab === 'teams'
              ? 'border-[#9f224e] text-[#9f224e]'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>Quản lý đội & đối chiếu</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveAdminTab('ranking')}
          className={`px-4 py-3 text-sm font-black flex items-center gap-2 border-b-2 transition cursor-pointer -mb-px ${
            activeAdminTab === 'ranking'
              ? 'border-[#9f224e] text-[#9f224e]'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Trophy className="w-4 h-4" />
          <span>Bảng xếp hạng (Ranking)</span>
        </button>
      </div>

      {activeAdminTab === 'ranking' ? (
        <AdminRankingTab teams={teams} members={members} onFeedback={setActionFeedback} />
      ) : (
        <>
          {/* Bảng Điều Khiển Bật / Tắt Tính Năng (ON / OFF) */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-[#9f224e]/10 text-[#9f224e] flex items-center justify-center shrink-0">
              <SlidersHorizontal className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-black text-slate-900 uppercase tracking-wide">
                Điều Khiển Nút & Tính Năng Người Dùng (ON / OFF)
              </h2>
              <p className="text-[11px] text-slate-500">
                Bật hoặc tắt ngay lập tức các nút thao tác cho tất cả người dùng truy cập hệ thống.
              </p>
            </div>
          </div>

          <span className="text-[11px] font-semibold text-slate-500 bg-slate-100 px-2.5 py-1 rounded-lg self-start sm:self-auto">
            Đang bật: {[
              featureFlags.allow_create_team,
              featureFlags.allow_join_team,
              featureFlags.allow_kick_member,
              featureFlags.allow_switch_role,
            ].filter(Boolean).length}/4 tính năng
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {FEATURE_TOGGLE_ITEMS.map((item) => {
            const isEnabled = featureFlags[item.key];
            const isSaving = savingFlagKey === item.key;

            return (
              <div
                key={item.key}
                className={`p-3.5 rounded-xl border transition-all flex items-center justify-between gap-3 ${
                  isEnabled
                    ? 'bg-emerald-50/40 border-emerald-200'
                    : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {item.group}
                  </div>
                  <div className="text-xs font-black text-slate-900 mt-0.5 flex items-center gap-1.5">
                    <span>{item.label}</span>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${
                        isEnabled
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-rose-100 text-rose-700'
                      }`}
                    >
                      {isEnabled ? 'ON' : 'OFF'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                    {item.desc}
                  </div>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={isEnabled}
                  disabled={Boolean(savingFlagKey)}
                  onClick={() => handleToggleFeatureFlag(item.key, item.label)}
                  title={isEnabled ? `Bấm để TẮT ${item.label}` : `Bấm để BẬT ${item.label}`}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none disabled:opacity-60 ${
                    isEnabled ? 'bg-emerald-600' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-flex h-5 w-5 transform items-center justify-center rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                      isEnabled ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  >
                    {isSaving && <Loader2 className="w-3 h-3 animate-spin text-slate-600" />}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Statistics Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <p className="text-xs font-medium text-slate-500">Tổng số đội</p>
          <p className="text-2xl font-black text-slate-900 mt-1">{stats.totalTeams}</p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {stats.teams42km} đội 42km • {stats.teams21km} đội 21km
          </p>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <p className="text-xs font-medium text-slate-500">Đội đã hoàn thành</p>
          <p className="text-2xl font-black text-emerald-600 mt-1">{stats.completedTeams}</p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Đủ 15/15 chính thức & đủ ảnh • {stats.totalTeams - stats.completedTeams} đội chưa xong
          </p>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <p className="text-xs font-medium text-slate-500">Tổng thành viên</p>
          <p className="text-2xl font-black text-slate-900 mt-1">{stats.totalMembers}</p>
          <p className="text-[11px] text-slate-500 mt-0.5">VĐV đã vào nhóm</p>
        </div>

        <div className="bg-white p-4 rounded-xl border border-emerald-100 bg-emerald-50/30 shadow-sm">
          <p className="text-xs font-medium text-emerald-700 flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            Khớp chuẩn BTC
          </p>
          <p className="text-2xl font-black text-emerald-700 mt-1">{stats.totalMatched}</p>
          <p className="text-[11px] text-emerald-600 mt-0.5">Đúng cự ly & giới tính</p>
        </div>

        <div
          onClick={() => setSelectedWarningFilter('warnings_only')}
          className={`p-4 rounded-xl border shadow-sm cursor-pointer transition ${
            selectedWarningFilter === 'warnings_only'
              ? 'bg-rose-50 border-rose-400 ring-2 ring-rose-400'
              : 'bg-white border-rose-200 hover:border-rose-300'
          }`}
        >
          <p className="text-xs font-bold text-rose-600 flex items-center gap-1">
            <AlertTriangle className="w-3.5 h-3.5 text-rose-500" />
            Lệch cự ly / giới tính
          </p>
          <p className="text-2xl font-black text-rose-600 mt-1">{stats.totalWarnings}</p>
          <p className="text-[11px] text-rose-500 mt-0.5 font-medium">Click để lọc nhanh</p>
        </div>

        <div className="bg-white p-4 rounded-xl border border-amber-200 shadow-sm">
          <p className="text-xs font-medium text-amber-700 flex items-center gap-1">
            <HelpCircle className="w-3.5 h-3.5 text-amber-600" />
            Chưa có trong dữ liệu BTC
          </p>
          <p className="text-2xl font-black text-amber-700 mt-1">{stats.totalNotFound}</p>
          <p className="text-[11px] text-amber-600 mt-0.5">Cần đối chiếu thêm</p>
        </div>
      </div>

      {/* Search and Filters Bar */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-3">
        <div className="flex flex-col md:flex-row gap-3">
          {/* Search box */}
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Tìm theo Tên Đội, Tên VĐV, USER ID, Số BIB, CCCD, SĐT, Passcode..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#9f224e] focus:bg-white transition"
            />
            {searchTerm && (
              <button
                onClick={() => setSearchTerm('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400 hover:text-slate-600 px-1 py-0.5"
              >
                Xóa
              </button>
            )}
          </div>

          {/* Filter Cự ly */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 md:pb-0">
            <span className="text-xs text-slate-400 font-medium pl-1">Cự ly:</span>
            {(['all', '42km', '21km'] as const).map((cat) => (
              <button
                key={cat}
                onClick={() => setSelectedCategory(cat)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                  selectedCategory === cat
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {cat === 'all' ? 'Tất cả' : cat}
              </button>
            ))}
          </div>

          {/* Filter Tình trạng */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 md:pb-0">
            <span className="text-xs text-slate-400 font-medium pl-1">Trạng thái:</span>
            {(['all', 'completed', 'recruiting'] as const).map((st) => (
              <button
                key={st}
                onClick={() => setSelectedStatus(st)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                  selectedStatus === st
                    ? 'bg-[#9f224e] text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {st === 'all' ? 'Tất cả' : st === 'completed' ? 'Hoàn thành (15/15 CT & đủ ảnh)' : 'Chưa hoàn thành'}
              </button>
            ))}
          </div>
        </div>

        {/* Sub-bar: Warning filter & Expand/Collapse */}
        <div className="flex flex-wrap items-center justify-between pt-2 border-t border-slate-100 text-xs">
          <div className="flex items-center gap-2">
            <span className="text-slate-500 font-medium flex items-center gap-1">
              <Filter className="w-3.5 h-3.5" />
              Lọc đối chiếu:
            </span>
            <button
              onClick={() => setSelectedWarningFilter('all')}
              className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                selectedWarningFilter === 'all'
                  ? 'bg-slate-800 text-white font-bold'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              Tất cả ({teamsWithMembers.length})
            </button>
            <button
              onClick={() => setSelectedWarningFilter('warnings_only')}
              className={`px-2.5 py-1 rounded-md transition cursor-pointer flex items-center gap-1 ${
                selectedWarningFilter === 'warnings_only'
                  ? 'bg-rose-600 text-white font-bold'
                  : 'text-rose-600 hover:bg-rose-50'
              }`}
            >
              <AlertTriangle className="w-3 h-3" />
              Chỉ đội có cảnh báo ({teamsWithMembers.filter((t) => t.warningCount > 0).length})
            </button>
            <button
              onClick={() => setSelectedWarningFilter('matched_only')}
              className={`px-2.5 py-1 rounded-md transition cursor-pointer flex items-center gap-1 ${
                selectedWarningFilter === 'matched_only'
                  ? 'bg-emerald-600 text-white font-bold'
                  : 'text-emerald-700 hover:bg-emerald-50'
              }`}
            >
              <CheckCircle2 className="w-3 h-3" />
              Đội chuẩn 100% ({teamsWithMembers.filter((t) => t.warningCount === 0).length})
            </button>
          </div>

          <div className="flex items-center gap-2 mt-2 sm:mt-0">
            <span className="text-slate-400">
              Hiển thị: <strong className="text-slate-800">{filteredTeams.length}</strong> / {teams.length} đội
            </span>
            <button
              onClick={handleToggleExpandAll}
              className="px-2.5 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium transition cursor-pointer flex items-center gap-1"
            >
              {expandedTeamIds.size === teamsWithMembers.length ? (
                <>
                  <ChevronUp className="w-3.5 h-3.5" /> Thu gọn tất cả
                </>
              ) : (
                <>
                  <ChevronDown className="w-3.5 h-3.5" /> Mở rộng tất cả
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Teams Listing */}
      {filteredTeams.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center space-y-3">
          <Users className="w-12 h-12 text-slate-300 mx-auto" />
          <h3 className="text-base font-bold text-slate-800">Không tìm thấy nhóm phù hợp</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Không có đội đua nào khớp với bộ lọc hoặc từ khóa tìm kiếm hiện tại. Thử xóa bộ lọc để
            xem toàn bộ.
          </p>
          <button
            onClick={() => {
              setSearchTerm('');
              setSelectedCategory('all');
              setSelectedStatus('all');
              setSelectedWarningFilter('all');
            }}
            className="px-4 py-2 bg-slate-900 text-white rounded-xl text-xs font-bold cursor-pointer"
          >
            Đặt lại bộ lọc
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredTeams.map((team, idx) => {
            const isExpanded = expandedTeamIds.has(team.id);
            const isCompleted = team.isCompleted;
            const fullMissingPhotos = team.fullOfficial && !isCompleted;

            return (
              <div
                key={team.id}
                className={`bg-white rounded-2xl border transition shadow-sm overflow-hidden ${
                  team.warningCount > 0
                    ? 'border-rose-300 ring-1 ring-rose-200'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                {/* Team Accordion Header */}
                <div
                  onClick={() => handleToggleTeam(team.id)}
                  className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 cursor-pointer hover:bg-slate-50/70 transition select-none"
                >
                  <div className="flex items-start sm:items-center gap-3">
                    <span className="w-7 h-7 rounded-lg bg-slate-100 text-slate-600 font-mono text-xs font-bold flex items-center justify-center shrink-0">
                      {idx + 1}
                    </span>

                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-lg font-black text-slate-900 tracking-tight">
                          {team.name}
                        </h2>

                        <span
                          className={`px-2.5 py-0.5 rounded-full text-xs font-black uppercase tracking-wider ${
                            team.category === '42km'
                              ? 'bg-rose-100 text-rose-700'
                              : 'bg-blue-100 text-blue-700'
                          }`}
                        >
                          {team.category}
                        </span>

                        {isCompleted ? (
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                            Đã hoàn thành (15/15 CT{team.quota.reserveCount > 0 ? ` + ${team.quota.reserveCount} DB` : ''} & đủ ảnh {team.photoCount}/{team.quota.total})
                          </span>
                        ) : fullMissingPhotos ? (
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800">
                            Đủ 15/15 CT • Thiếu ảnh ({team.photoCount}/{team.quota.total})
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800">
                            Đang tuyển ({team.quota.officialCount}/15 CT{team.quota.reserveCount > 0 ? ` + ${team.quota.reserveCount} DB` : ''} • Ảnh: {team.photoCount}/{team.quota.total})
                          </span>
                        )}

                        {team.warningCount > 0 ? (
                          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-600 text-white flex items-center gap-1 animate-pulse">
                            <AlertTriangle className="w-3 h-3" />
                            {team.warningCount} cảnh báo lệch dữ liệu
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200">
                            ✓ Dữ liệu chuẩn
                          </span>
                        )}
                      </div>

                      {/* Captain & Passcode Info */}
                      <div className="flex flex-wrap items-center gap-y-1 gap-x-4 text-xs text-slate-500">
                        <span className="flex items-center gap-1 text-slate-700 font-medium">
                          <strong>Đội trưởng:</strong> {team.captain_name}
                        </span>
                        <span className="flex items-center gap-1">
                          <Phone className="w-3 h-3 text-slate-400" />
                          {team.captain_phone}
                        </span>
                        {team.captain_email && (
                          <span className="flex items-center gap-1">
                            <Mail className="w-3 h-3 text-slate-400" />
                            {team.captain_email}
                          </span>
                        )}
                        <span className="flex items-center gap-1 font-mono text-slate-600 bg-slate-100 px-2 py-0.5 rounded">
                          <KeyRound className="w-3 h-3 text-amber-600" />
                          Passcode: <strong>{team.passcode}</strong>
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Quota Progress, Delete Team & Arrow */}
                  <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 pt-2 lg:pt-0 border-t lg:border-t-0 border-slate-100">
                    <div className="text-right text-xs">
                      <div className="font-bold text-slate-800">
                        Chính thức:{' '}
                        <span className="text-blue-600">
                          {team.quota.officialMale}/10 Nam
                        </span>{' '}
                        •{' '}
                        <span className="text-rose-600">
                          {team.quota.officialFemale}/5 Nữ
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Dự bị: {team.quota.reserveMale}/2 Nam • {team.quota.reserveFemale}/1 Nữ
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeleteError(null);
                        setShowSecondConfirm(false);
                        setTeamToDelete({
                          id: team.id,
                          name: team.name,
                          category: team.category,
                          memberCount: team.members.length,
                        });
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-600 text-rose-600 hover:text-white border border-rose-200 hover:border-rose-600 text-[11px] font-bold flex items-center gap-1 transition cursor-pointer"
                      title={`Xóa nhóm "${team.name}" khỏi hệ thống`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Xóa nhóm</span>
                    </button>

                    <div className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-600 transition">
                      {isExpanded ? (
                        <ChevronUp className="w-4 h-4" />
                      ) : (
                        <ChevronDown className="w-4 h-4" />
                      )}
                    </div>
                  </div>
                </div>

                {/* Team Members Table (Expanded) */}
                {isExpanded && (
                  <div className="border-t border-slate-200 bg-slate-50/50 p-4 sm:p-6">
                    <div className="flex items-center justify-between mb-3">
                      <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                        <Users className="w-4 h-4 text-[#9f224e]" />
                        Danh sách VĐV trong đội ({team.members.length} thành viên)
                      </h4>
                      <span className="text-[11px] text-slate-400">
                        Bấm vào dòng để xem chi tiết đầy đủ hồ sơ BTC
                      </span>
                    </div>

                    {team.members.length === 0 ? (
                      <p className="text-xs text-slate-400 italic py-4 text-center">
                        Đội chưa có thành viên nào tham gia.
                      </p>
                    ) : (
                      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-slate-100/80 border-b border-slate-200 text-slate-600 font-bold uppercase tracking-wider text-[11px]">
                              <th className="py-3 px-3 w-10 text-center">STT</th>
                              <th className="py-3 px-3">Vai Trò</th>
                              <th className="py-3 px-3">USER ID</th>
                              <th className="py-3 px-3">Họ Tên</th>
                              <th className="py-3 px-3 text-center">Giới Tính</th>
                              <th className="py-3 px-3 text-center">Cự Ly</th>
                              <th className="py-3 px-3">CCCD</th>
                              <th className="py-3 px-3">Năm Sinh</th>
                              <th className="py-3 px-3">SĐT VĐV</th>
                              <th className="py-3 px-3 text-center">Số BIB</th>
                              <th className="py-3 px-3 text-center">CCCD / Passport</th>
                              <th className="py-3 px-4">Đối Chiếu BTC</th>
                              <th className="py-3 px-3 text-center whitespace-nowrap">Nâng / Hạ Vai Trò</th>
                              <th className="py-3 px-3 text-center">Thao Tác</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {team.members.map((member, mIdx) => {
                              const val = member.validation;
                              const sheet = val.sheetRunner;
                              const isWarning = val.status !== 'matched';
                              const switchRule = canSwitchRole(member, team.members);
                              const isSwitching = switchingMemberId === member.id;

                              return (
                                <tr
                                  key={member.id}
                                  onClick={() =>
                                    setSelectedRunnerDetail({
                                      member,
                                      sheetRunner: sheet,
                                      teamName: team.name,
                                      teamCategory: team.category,
                                      warnings: val.warnings,
                                    })
                                  }
                                  className={`hover:bg-slate-50 transition cursor-pointer ${
                                    isWarning ? 'bg-rose-50/40' : ''
                                  }`}
                                >
                                  <td className="py-3 px-3 text-center text-slate-400 font-mono">
                                    {mIdx + 1}
                                  </td>

                                  <td className="py-3 px-3">
                                    <span
                                      className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                                        member.role === 'official'
                                          ? 'bg-blue-100 text-blue-800'
                                          : 'bg-purple-100 text-purple-800'
                                      }`}
                                    >
                                      {member.role === 'official' ? 'Chính thức' : 'Dự bị'}
                                    </span>
                                  </td>

                                  <td className="py-3 px-3 font-mono font-bold text-slate-900">
                                    {member.user_id ? (
                                      <span className="flex items-center gap-1">
                                        <IdCard className="w-3 h-3 text-slate-400" />
                                        {member.user_id}
                                      </span>
                                    ) : (
                                      <span className="text-slate-400 italic">Chưa có</span>
                                    )}
                                  </td>

                                  <td className="py-3 px-3">
                                    <div className="font-bold text-slate-900">
                                      {member.full_name}
                                    </div>
                                    {sheet && sheet.fullName && sheet.fullName !== member.full_name && (
                                      <div className="text-[11px] text-slate-500">
                                        BTC: <strong>{sheet.fullName}</strong>
                                      </div>
                                    )}
                                    {sheet?.bibName && (
                                      <div className="text-[10px] text-slate-400 italic">
                                        Tên BIB: {sheet.bibName}
                                      </div>
                                    )}
                                  </td>

                                  {/* Giới tính */}
                                  <td className="py-3 px-3 text-center">
                                    <div className="flex flex-col items-center">
                                      <span
                                        className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                                          member.gender === 'Nam'
                                            ? 'bg-blue-50 text-blue-700'
                                            : 'bg-rose-50 text-rose-700'
                                        }`}
                                      >
                                        {member.gender}
                                      </span>
                                      {sheet && sheet.gender !== member.gender && (
                                        <span className="text-[10px] font-bold text-rose-600 mt-0.5">
                                          BTC: {sheet.gender} ({sheet.rawGender})
                                        </span>
                                      )}
                                    </div>
                                  </td>

                                  {/* Cự ly */}
                                  <td className="py-3 px-3 text-center">
                                    <div className="flex flex-col items-center">
                                      <span className="font-bold text-slate-800">
                                        {member.distance}
                                      </span>
                                      {sheet && sheet.distance !== team.category && (
                                        <span className="text-[10px] font-black text-rose-600 bg-rose-100 px-1 rounded mt-0.5">
                                          BTC: {sheet.distance} ({sheet.rawDistance})
                                        </span>
                                      )}
                                    </div>
                                  </td>

                                  {/* CCCD */}
                                  <td className="py-3 px-3 font-mono text-slate-600">
                                    {sheet?.cccd || '—'}
                                  </td>

                                  {/* Năm sinh */}
                                  <td className="py-3 px-3 text-slate-600">
                                    {sheet?.birthYear || '—'}
                                  </td>

                                  {/* SĐT */}
                                  <td className="py-3 px-3 font-mono text-slate-700">
                                    {sheet?.phone || '—'}
                                  </td>

                                  {/* Số BIB */}
                                  <td className="py-3 px-3 text-center font-mono font-bold text-amber-700">
                                    {sheet?.bibNumber || member.bib_number || 'Chưa gán'}
                                  </td>

                                  {/* Ảnh Cá Nhân */}
                                  <td
                                    className="py-3 px-3 text-center"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    {member.photo_url ? (
                                      <a
                                        href={member.photo_url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[11px] font-bold transition"
                                        title="Mở ảnh cá nhân trên Google Drive"
                                      >
                                        <ImageIcon className="w-3 h-3" />
                                        <span>Xem ảnh</span>
                                      </a>
                                    ) : (
                                      <span className="text-[11px] text-slate-400 italic">
                                        Chưa nộp
                                      </span>
                                    )}
                                  </td>

                                  {/* Đối chiếu status badge */}
                                  <td className="py-3 px-4">
                                    {val.status === 'matched' ? (
                                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800">
                                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                                        Khớp BTC
                                      </span>
                                    ) : val.status === 'not_found' ? (
                                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800">
                                        <HelpCircle className="w-3.5 h-3.5 text-amber-600" />
                                        Chưa có trong dữ liệu BTC
                                      </span>
                                    ) : (
                                      <div className="space-y-0.5">
                                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-800">
                                          <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                                          LỆCH DỮ LIỆU
                                        </span>
                                        {val.warnings.map((w, wIdx) => (
                                          <div
                                            key={wIdx}
                                            className="text-[10px] text-rose-600 font-medium"
                                          >
                                            • {w}
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </td>

                                  {/* Nâng / Hạ vai trò (Admin luôn thao tác được, hỗ trợ đổi 1–1 khi suất đích đầy) */}
                                  <td
                                    className="py-3 px-3 text-center whitespace-nowrap"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    {member.role === 'reserve' ? (
                                      <button
                                        type="button"
                                        onClick={() => handleSwitchMemberRole(team, member)}
                                        disabled={isSwitching || !switchRule.canSwitch}
                                        title={
                                          !switchRule.canSwitch
                                            ? switchRule.error
                                            : switchRule.requiresSwap
                                            ? 'Suất Chính thức đã đủ: bấm để chọn 1 VĐV Chính thức cùng giới tính hoán đổi 1–1'
                                            : 'Nâng lên đội hình Chính thức'
                                        }
                                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-all ${
                                          switchRule.canSwitch
                                            ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 cursor-pointer'
                                            : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed opacity-60'
                                        }`}
                                      >
                                        {isSwitching ? (
                                          <Loader2 className="w-3 h-3 animate-spin" />
                                        ) : switchRule.requiresSwap ? (
                                          <ArrowLeftRight className="w-3 h-3 text-emerald-600" />
                                        ) : (
                                          <ArrowUp className="w-3 h-3 text-emerald-600" />
                                        )}
                                        <span>
                                          {switchRule.requiresSwap ? 'Đổi lên CT' : 'Nâng Chính thức'}
                                        </span>
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => handleSwitchMemberRole(team, member)}
                                        disabled={isSwitching || !switchRule.canSwitch}
                                        title={
                                          !switchRule.canSwitch
                                            ? switchRule.error
                                            : switchRule.requiresSwap
                                            ? 'Suất Dự bị đã đủ: bấm để chọn 1 VĐV Dự bị cùng giới tính hoán đổi 1–1'
                                            : 'Chuyển sang đội hình Dự bị'
                                        }
                                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-all ${
                                          switchRule.canSwitch
                                            ? 'bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 cursor-pointer'
                                            : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed opacity-60'
                                        }`}
                                      >
                                        {isSwitching ? (
                                          <Loader2 className="w-3 h-3 animate-spin" />
                                        ) : switchRule.requiresSwap ? (
                                          <ArrowLeftRight className="w-3 h-3 text-amber-600" />
                                        ) : (
                                          <ArrowDown className="w-3 h-3 text-amber-600" />
                                        )}
                                        <span>
                                          {switchRule.requiresSwap ? 'Đổi xuống DB' : 'Hạ Dự bị'}
                                        </span>
                                      </button>
                                    )}
                                  </td>

                                  {/* Xóa thành viên */}
                                  <td
                                    className="py-3 px-3 text-center"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setDeleteError(null);
                                        setShowSecondConfirm(false);
                                        setMemberToDelete({
                                          teamId: team.id,
                                          teamName: team.name,
                                          teamCaptainId: team.user_id,
                                          member,
                                        });
                                      }}
                                      className="p-1.5 rounded-lg text-rose-500 hover:text-white hover:bg-rose-600 border border-transparent hover:border-rose-600 transition cursor-pointer inline-flex items-center gap-1 text-[11px] font-semibold"
                                      title={`Xóa VĐV "${member.full_name}" khỏi nhóm`}
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                      <span>Xóa</span>
                                    </button>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
        </>
      )}

      {/* Detail Modal for a single Runner (Full Google Sheets row inspection) */}
      {selectedRunnerDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-2xl border border-slate-200">
            {/* Modal Header */}
            <div className="p-6 border-b border-slate-100 bg-slate-900 text-white rounded-t-2xl">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-xs uppercase tracking-wider text-slate-400 font-bold">
                    Chi tiết hồ sơ VĐV (Hệ thống BTC)
                  </span>
                  <h3 className="text-xl font-black text-white mt-0.5">
                    {selectedRunnerDetail.member.full_name}
                  </h3>
                  <p className="text-xs text-slate-300 mt-1">
                    Đội: <strong>{selectedRunnerDetail.teamName}</strong> (Cự ly{' '}
                    <strong>{selectedRunnerDetail.teamCategory}</strong>)
                  </p>
                </div>
                <button
                  onClick={() => setSelectedRunnerDetail(null)}
                  className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center cursor-pointer"
                >
                  ✕
                </button>
              </div>
            </div>

            {/* Modal Body */}
            <div className="p-6 space-y-5 text-xs">
              {/* Ảnh cá nhân xác nhận (Google Drive) */}
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  {selectedRunnerDetail.member.photo_url &&
                  getDriveThumbnailUrl(selectedRunnerDetail.member.photo_url, 200) ? (
                    <img
                      src={getDriveThumbnailUrl(selectedRunnerDetail.member.photo_url, 200) || ''}
                      alt={selectedRunnerDetail.member.full_name}
                      onError={(e) => {
                        (e.currentTarget as HTMLImageElement).style.display = 'none';
                      }}
                      className="w-14 h-14 rounded-xl object-cover border border-slate-300 bg-white shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-xl bg-slate-200 text-slate-400 flex items-center justify-center shrink-0">
                      <ImageIcon className="w-5 h-5" />
                    </div>
                  )}
                  <div>
                    <div className="font-bold text-slate-900">Ảnh mặt trước CCCD / Passport</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {selectedRunnerDetail.member.photo_url
                        ? 'VĐV đã nộp ảnh mặt trước giấy tờ để BTC đối chiếu.'
                        : 'VĐV này chưa nộp ảnh mặt trước CCCD / Passport.'}
                    </div>
                  </div>
                </div>

                {selectedRunnerDetail.member.photo_url && (
                  <a
                    href={selectedRunnerDetail.member.photo_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold inline-flex items-center gap-1.5 shrink-0 transition"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Mở ảnh trên Drive</span>
                  </a>
                )}
              </div>

              {/* Warnings alert if any */}
              {selectedRunnerDetail.warnings.length > 0 && (
                <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 space-y-1">
                  <div className="font-bold flex items-center gap-1.5 text-rose-700">
                    <AlertTriangle className="w-4 h-4 text-rose-600" />
                    Cảnh báo đối chiếu:
                  </div>
                  {selectedRunnerDetail.warnings.map((w, idx) => (
                    <div key={idx} className="text-xs pl-5 font-medium">
                      • {w}
                    </div>
                  ))}
                </div>
              )}

              {/* Data comparison grid */}
              {selectedRunnerDetail.sheetRunner ? (
                <div className="space-y-4">
                  <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Toàn bộ thông tin đối chiếu từ hệ thống BTC
                  </h4>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                      <span className="text-[11px] text-slate-400 block">USER ID</span>
                      <strong className="text-sm font-mono text-slate-900">
                        {selectedRunnerDetail.sheetRunner.userId}
                      </strong>
                    </div>

                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                      <span className="text-[11px] text-slate-400 block">Số BIB</span>
                      <strong className="text-sm font-mono text-amber-700">
                        {selectedRunnerDetail.sheetRunner.bibNumber || 'Chưa gán số'}
                      </strong>
                    </div>

                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                      <span className="text-[11px] text-slate-400 block">Họ và Tên</span>
                      <strong className="text-sm text-slate-900">
                        {selectedRunnerDetail.sheetRunner.fullName}
                      </strong>
                    </div>

                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                      <span className="text-[11px] text-slate-400 block">Tên in trên BIB</span>
                      <strong className="text-sm text-slate-900">
                        {selectedRunnerDetail.sheetRunner.bibName || '—'}
                      </strong>
                    </div>

                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                      <span className="text-[11px] text-slate-400 block">CCCD / Hộ chiếu</span>
                      <strong className="text-sm font-mono text-slate-900">
                        {selectedRunnerDetail.sheetRunner.cccd || '—'}
                      </strong>
                    </div>

                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                      <span className="text-[11px] text-slate-400 block">Số điện thoại</span>
                      <strong className="text-sm font-mono text-slate-900">
                        {selectedRunnerDetail.sheetRunner.phone || '—'}
                      </strong>
                    </div>

                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                      <span className="text-[11px] text-slate-400 block">Cự ly đăng ký BTC</span>
                      <strong className="text-sm text-slate-900">
                        {selectedRunnerDetail.sheetRunner.distance} (Gốc:{' '}
                        {selectedRunnerDetail.sheetRunner.rawDistance})
                      </strong>
                    </div>

                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                      <span className="text-[11px] text-slate-400 block">Giới tính BTC</span>
                      <strong className="text-sm text-slate-900">
                        {selectedRunnerDetail.sheetRunner.gender} (Gốc:{' '}
                        {selectedRunnerDetail.sheetRunner.rawGender})
                      </strong>
                    </div>

                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                      <span className="text-[11px] text-slate-400 block">Năm / Ngày sinh</span>
                      <strong className="text-sm text-slate-900">
                        {selectedRunnerDetail.sheetRunner.birthYear || '—'}
                      </strong>
                    </div>

                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                      <span className="text-[11px] text-slate-400 block">Khu vực xuất phát (PEN)</span>
                      <strong className="text-sm text-slate-900">
                        {selectedRunnerDetail.sheetRunner.pen || '—'}
                      </strong>
                    </div>

                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                      <span className="text-[11px] text-slate-400 block">Size áo thi đấu</span>
                      <strong className="text-sm text-slate-900">
                        {selectedRunnerDetail.sheetRunner.shirtSize || '—'}
                      </strong>
                    </div>

                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                      <span className="text-[11px] text-slate-400 block">Size áo Finisher</span>
                      <strong className="text-sm text-slate-900">
                        {selectedRunnerDetail.sheetRunner.finisherShirtSize || '—'}
                      </strong>
                    </div>

                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                      <span className="text-[11px] text-slate-400 block">Tỉnh thành</span>
                      <strong className="text-sm text-slate-900">
                        {selectedRunnerDetail.sheetRunner.city || '—'}
                      </strong>
                    </div>

                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                      <span className="text-[11px] text-slate-400 block">Quốc tịch</span>
                      <strong className="text-sm text-slate-900">
                        {selectedRunnerDetail.sheetRunner.nationality || '—'}
                      </strong>
                    </div>

                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-100 col-span-2">
                      <span className="text-[11px] text-slate-400 block">Liên hệ khẩn cấp</span>
                      <strong className="text-sm text-slate-900">
                        {selectedRunnerDetail.sheetRunner.emergencyContact || '—'}{' '}
                        {selectedRunnerDetail.sheetRunner.emergencyPhone
                          ? `(${selectedRunnerDetail.sheetRunner.emergencyPhone})`
                          : ''}
                      </strong>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-6 rounded-xl bg-amber-50 border border-amber-200 text-center space-y-2">
                  <HelpCircle className="w-8 h-8 text-amber-500 mx-auto" />
                  <p className="text-sm font-bold text-amber-900">
                    Không tìm thấy hồ sơ của VĐV trong dữ liệu đăng ký BTC
                  </p>
                  <p className="text-xs text-amber-700">
                    Mã USER ID "{selectedRunnerDetail.member.user_id}" hiện chưa xuất hiện trong danh
                    sách đăng ký của BTC hoặc chưa được cập nhật vào hệ thống.
                  </p>
                </div>
              )}
            </div>

            <div className="p-4 bg-slate-50 border-t border-slate-100 rounded-b-2xl flex justify-end">
              <button
                onClick={() => setSelectedRunnerDetail(null)}
                className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold cursor-pointer transition"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Delete Team Modal */}
      {teamToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden">
            <div className="p-5 bg-rose-600 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Trash2 className="w-5 h-5" />
                <h3 className="text-base font-black">Xác Nhận Xóa Nhóm Đua</h3>
              </div>
              <button
                type="button"
                onClick={() => !deleteLoading && setTeamToDelete(null)}
                className="p-1 rounded-lg hover:bg-white/20 transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs text-slate-700 leading-relaxed">
              <p>
                Bạn có chắc chắn muốn xóa vĩnh viễn nhóm{' '}
                <strong className="text-slate-900">{teamToDelete.name}</strong> (Cự ly{' '}
                <strong className="text-rose-700">{teamToDelete.category}</strong>, hiện có{' '}
                <strong>{teamToDelete.memberCount} thành viên</strong>)?
              </p>

              {deleteError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-800 flex items-start gap-2 font-medium">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{deleteError}</span>
                </div>
              )}
            </div>

            <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={deleteLoading}
                onClick={() => {
                  setShowSecondConfirm(false);
                  setTeamToDelete(null);
                }}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer transition disabled:opacity-50"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                disabled={deleteLoading}
                onClick={() => setShowSecondConfirm(true)}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Xóa vĩnh viễn nhóm</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Delete Member Modal (Bước 1/2) */}
      {memberToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden">
            <div className="p-5 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Trash2 className="w-5 h-5 text-rose-400" />
                <h3 className="text-base font-black">Xác Nhận Xóa Thành Viên</h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!deleteLoading) {
                    setShowSecondConfirm(false);
                    setMemberToDelete(null);
                  }
                }}
                className="p-1 rounded-lg hover:bg-white/10 transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs text-slate-700 leading-relaxed">
              <p>
                Bạn có chắc muốn xóa VĐV{' '}
                <strong className="text-slate-900">{memberToDelete.member.full_name}</strong>{' '}
                (USER ID:{' '}
                <strong className="font-mono text-slate-900">
                  {memberToDelete.member.user_id || '---'}
                </strong>
                , Vai trò:{' '}
                <strong>
                  {memberToDelete.member.role === 'official' ? 'Chính thức' : 'Dự bị'}
                </strong>
                ) khỏi nhóm <strong>{memberToDelete.teamName}</strong>?
              </p>

              {(memberToDelete.member.user_id === memberToDelete.teamCaptainId ||
                memberToDelete.member.full_name.includes('Đội trưởng')) && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    <strong>Lưu ý:</strong> Đây đang là tài khoản <strong>Đội trưởng</strong> của nhóm. Nếu muốn giải tán cả nhóm, hãy dùng nút <strong>Xóa nhóm</strong>.
                  </span>
                </div>
              )}

              {deleteError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-800 flex items-start gap-2 font-medium">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{deleteError}</span>
                </div>
              )}
            </div>

            <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={deleteLoading}
                onClick={() => {
                  setShowSecondConfirm(false);
                  setMemberToDelete(null);
                }}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer transition disabled:opacity-50"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                disabled={deleteLoading}
                onClick={() => setShowSecondConfirm(true)}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Xóa thành viên</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Second Confirmation Popup (Bước 2/2 - Chống bấm nhầm) */}
      {showSecondConfirm && (teamToDelete || memberToDelete) && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white rounded-2xl max-w-sm w-full shadow-2xl border-2 border-rose-500 overflow-hidden">
            <div className="p-4 bg-rose-700 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-amber-300 shrink-0" />
                <h3 className="text-sm font-black uppercase tracking-wide">
                  Xác nhận lại lần cuối
                </h3>
              </div>
              <button
                type="button"
                disabled={deleteLoading}
                onClick={() => setShowSecondConfirm(false)}
                className="p-1 rounded-lg hover:bg-white/20 transition cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs text-slate-700 leading-relaxed">
              {teamToDelete ? (
                <p>
                  Dữ liệu sau khi xóa <strong>KHÔNG THỂ KHÔI PHỤC</strong>. Bạn chắc chắn 100% muốn xóa vĩnh viễn nhóm{' '}
                  <strong className="text-rose-700">{teamToDelete.name}</strong> (cùng{' '}
                  <strong>{teamToDelete.memberCount} thành viên</strong>) khỏi Supabase?
                </p>
              ) : memberToDelete ? (
                <p>
                  Dữ liệu sau khi xóa <strong>KHÔNG THỂ KHÔI PHỤC</strong>. Bạn chắc chắn 100% muốn xóa VĐV{' '}
                  <strong className="text-rose-700">{memberToDelete.member.full_name}</strong> (ID:{' '}
                  <strong className="font-mono">{memberToDelete.member.user_id || '---'}</strong>) khỏi nhóm{' '}
                  <strong>{memberToDelete.teamName}</strong>?
                </p>
              ) : null}
            </div>

            <div className="p-4 bg-rose-50/70 border-t border-rose-200 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={deleteLoading}
                onClick={() => setShowSecondConfirm(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer transition disabled:opacity-50"
              >
                Quay lại
              </button>
              <button
                type="button"
                disabled={deleteLoading}
                onClick={teamToDelete ? handleConfirmDeleteTeam : handleConfirmDeleteMember}
                className="px-4 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold flex items-center gap-1.5 shadow-md shadow-rose-700/30 cursor-pointer transition disabled:opacity-50"
              >
                {deleteLoading ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Đang xóa...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Đồng ý xóa ngay</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Admin 1-1 Role Swap Modal */}
      {swapModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white rounded-2xl max-w-lg w-full max-h-[85vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
            <div className="p-5 bg-slate-900 text-white flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-300">
                  <ArrowLeftRight className="w-4 h-4" />
                  <span>Hoán đổi vai trò 1–1</span>
                </div>
                <h3 className="text-base font-black mt-1">
                  Đội: {swapModal.teamName}
                </h3>
                <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                  Suất{' '}
                  <strong>
                    {swapModal.targetRole === 'official' ? 'Chính thức' : 'Dự bị'} (
                    {parseGender(swapModal.sourceMember.gender)})
                  </strong>{' '}
                  đã đủ. Chọn 1 VĐV cùng giới tính bên dưới để đổi chỗ với{' '}
                  <strong className="text-white">{swapModal.sourceMember.full_name}</strong>:
                </p>
              </div>
              <button
                type="button"
                disabled={Boolean(switchingMemberId)}
                onClick={() => setSwapModal(null)}
                className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300 hover:text-white transition cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-2 flex-1">
              {swapModal.candidates.map((cand) => (
                <button
                  key={cand.id}
                  type="button"
                  disabled={Boolean(switchingMemberId)}
                  onClick={() => handleConfirmSwapRole(cand)}
                  className="w-full p-3 rounded-xl border border-slate-200 hover:border-[#9f224e] hover:bg-[#9f224e]/5 transition flex items-center justify-between gap-3 text-left cursor-pointer disabled:opacity-50"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 text-sm truncate">
                      {cand.full_name}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2">
                      <span>{parseGender(cand.gender)}</span>
                      {cand.user_id && <span className="font-mono">ID: {cand.user_id}</span>}
                      {cand.bib_number && <span className="font-mono">BIB: {cand.bib_number}</span>}
                      <span>
                        Hiện tại: {cand.role === 'official' ? 'Chính thức' : 'Dự bị'}
                      </span>
                    </div>
                  </div>
                  <span className="shrink-0 px-2.5 py-1.5 rounded-lg bg-[#9f224e] text-white text-[11px] font-bold inline-flex items-center gap-1">
                    {switchingMemberId === swapModal.sourceMember.id ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <ArrowLeftRight className="w-3 h-3" />
                    )}
                    Chọn đổi
                  </span>
                </button>
              ))}
            </div>

            <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end">
              <button
                type="button"
                disabled={Boolean(switchingMemberId)}
                onClick={() => setSwapModal(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer transition disabled:opacity-50"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
