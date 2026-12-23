import { FeatureFlags, MarathonRegistration, MemberGender, MemberRole, RaceResult, Team, TeamCategory, TeamMember, TeamRankingRow, TeamStatus, UserSession } from '../types';
import { calculateQuota, canSwitchRole, isTeamCompleted, parseGender, validateSlotAvailability } from '../utils/rules';
import { getStoredSupabaseConfig, getSupabaseClient } from './supabase';

const STORAGE_KEY_TEAMS = 'marathon_teams_real_v2';
const STORAGE_KEY_MEMBERS = 'marathon_members_real_v2';
const STORAGE_KEY_USER = 'marathon_current_user_v2';
const STORAGE_KEY_FEATURE_FLAGS = 'marathon_feature_flags_v1';

export const DEFAULT_FEATURE_FLAGS: FeatureFlags = {
  allow_create_team: true,
  allow_join_team: true,
  allow_kick_member: true,
  allow_switch_role: true,
};

// Khởi tạo người dùng mặc định không gắn dữ liệu giả
const DEFAULT_USER: UserSession = {
  id: '',
  name: 'VĐV / Đội trưởng',
  email: '',
  phone: '',
  isCaptain: false,
};

// Không dùng dữ liệu mẫu - chỉ dùng dữ liệu thực từ database
const INITIAL_TEAMS: Team[] = [];
const INITIAL_MEMBERS: TeamMember[] = [];

let lastDbError: { code?: string; message: string; table: string } | null = null;

function loadLocalTeams(): Team[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_TEAMS);
    if (!raw) return [];
    const list: Team[] = JSON.parse(raw);
    return list.filter((t) => !t.id.startsWith('team-42k-') && !t.id.startsWith('team-21k-'));
  } catch {
    return [];
  }
}

function saveLocalTeams(teams: Team[]) {
  try {
    localStorage.setItem(STORAGE_KEY_TEAMS, JSON.stringify(teams));
  } catch (e) {
    console.warn('LocalStorage saveLocalTeams error (likely iframe sandbox):', e);
  }
}

function loadLocalMembers(): TeamMember[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_MEMBERS);
    if (!raw) return [];
    const list: TeamMember[] = JSON.parse(raw);
    return list
      .filter((m) => !m.id.startsWith('m-'))
      .map((m) => ({ ...m, gender: parseGender(m.gender) }));
  } catch {
    return [];
  }
}

function saveLocalMembers(members: TeamMember[]) {
  try {
    localStorage.setItem(STORAGE_KEY_MEMBERS, JSON.stringify(members));
  } catch (e) {
    console.warn('LocalStorage saveLocalMembers error (likely iframe sandbox):', e);
  }
}

// Session management
export function getCurrentUser(): UserSession {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_USER);
    if (!raw) {
      try {
        localStorage.setItem(STORAGE_KEY_USER, JSON.stringify(DEFAULT_USER));
      } catch {}
      return DEFAULT_USER;
    }
    return JSON.parse(raw);
  } catch {
    return DEFAULT_USER;
  }
}

export function setCurrentUser(user: UserSession) {
  try {
    localStorage.setItem(STORAGE_KEY_USER, JSON.stringify(user));
  } catch (e) {
    console.warn('LocalStorage setCurrentUser error (likely iframe sandbox):', e);
  }
}

// Generate random UUID
function generateUUID(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export const api = {
  /**
   * Tra cứu thông tin VĐV từ bảng marathon_registrations trên Supabase
   */
  async lookupRegistration(
    regCodeOrUserId: string,
    options?: { userIdOnly?: boolean }
  ): Promise<MarathonRegistration | null> {
    const trimmed = regCodeOrUserId.trim();
    if (!trimmed) return null;

    const userIdOnly = options?.userIdOnly ?? false;
    if (userIdOnly && !/^\d{6}$/.test(trimmed)) {
      return null;
    }

    const supabase = getSupabaseClient();
    if (supabase) {
      try {
        const numId = parseInt(trimmed, 10);

        let query = supabase.from('marathon_registrations').select('*');
        if (userIdOnly) {
          query = query.eq('user_id', numId);
        } else if (!isNaN(numId)) {
          query = query.or(`user_id.eq.${numId},id.eq.${numId},sdt.eq.${trimmed},cccd.eq.${trimmed}`);
        } else {
          query = query.or(`sdt.eq.${trimmed},cccd.eq.${trimmed}`);
        }

        const { data, error } = await query.maybeSingle();

        if (!error && data) {
          // Chuẩn hóa giới tính: M/m -> Nam, F/f -> Nữ
          const rawGenderField = data.gioi_tinh ?? data.gender ?? data.sex ?? data.gioitinh ?? '';
          const gender: MemberGender = parseGender(rawGenderField);

          let dist = String(data.cu_ly || data.distance || '').trim();
          if (/42/i.test(dist)) dist = '42km';
          else if (/21/i.test(dist)) dist = '21km';
          else if (/10/i.test(dist)) dist = '10km';
          else if (/5/i.test(dist)) dist = '5km';
          else dist = dist || '42km';

          return {
            id: data.id,
            user_id: data.user_id,
            ho_ten: data.ho_ten || data.full_name || data.name || '',
            gioi_tinh: gender,
            cu_ly: dist,
            sdt: data.sdt || data.phone || data.so_dien_thoai || '',
            email: data.email || data.mail || data.e_mail || data.email_address || data.captain_email || '',
            cccd: data.cccd,
            so_bib: data.so_bib || data.bib || data.bib_number,
            nam_sinh: data.nam_sinh || data.birth_year || data.dob,
          };
        }
      } catch (err) {
        console.warn('Supabase lookupRegistration error:', err);
      }
    }

    // Tra cứu dự phòng trực tiếp từ Google Sheets TSV chính thức của BTC
    try {
      const { fetchGoogleSheetRunners } = await import('./googleSheets');
      const { runners } = await fetchGoogleSheetRunners();
      const directMatch = runners.get(trimmed);
      const matched = userIdOnly
        ? directMatch
        : directMatch ||
          Array.from(runners.values()).find(
            (r) => r.phone === trimmed || r.cccd === trimmed
          );

      if (matched) {
        return {
          user_id: matched.userId,
          ho_ten: matched.fullName,
          gioi_tinh: matched.gender,
          cu_ly: matched.distance,
          sdt: matched.phone,
          cccd: matched.cccd,
          so_bib: matched.bibNumber,
          nam_sinh: matched.birthYear,
        };
      }
    } catch (sheetErr) {
      console.warn('Google Sheets fallback lookup error:', sheetErr);
    }

    return null;
  },

  /**
   * Lấy thông tin hàng loạt VĐV từ bảng marathon_registrations theo danh sách user_id
   */
  async getRegistrationsByUserIds(userIds: string[]): Promise<Map<string, MarathonRegistration>> {
    const result = new Map<string, MarathonRegistration>();
    const cleanIds = Array.from(
      new Set(userIds.map((id) => String(id || '').trim()).filter(Boolean))
    );
    if (cleanIds.length === 0) return result;

    const supabase = getSupabaseClient();
    if (!supabase) return result;

    const mapRow = (row: any): MarathonRegistration => {
      const rawGenderField = row.gioi_tinh ?? row.gender ?? row.sex ?? row.gioitinh ?? '';
      const gender: MemberGender = parseGender(rawGenderField);

      let dist = String(row.cu_ly || row.distance || '').trim();
      if (/42/i.test(dist)) dist = '42km';
      else if (/21/i.test(dist)) dist = '21km';
      else if (/10/i.test(dist)) dist = '10km';
      else if (/5/i.test(dist)) dist = '5km';

      return {
        id: row.id,
        user_id: row.user_id,
        ho_ten: String(row.ho_ten ?? row.full_name ?? row.name ?? '').trim(),
        gioi_tinh: gender,
        cu_ly: dist,
        sdt: String(row.sdt ?? row.phone ?? row.so_dien_thoai ?? '').trim(),
        email: String(
          row.email ?? row.mail ?? row.e_mail ?? row.email_address ?? row.captain_email ?? ''
        ).trim(),
        cccd: String(row.cccd ?? row.cmnd ?? '').trim(),
        so_bib: String(row.so_bib ?? row.bib ?? row.bib_number ?? '').trim(),
        nam_sinh: row.nam_sinh ?? row.birth_year ?? row.dob ?? '',
      };
    };

    const numericIds = cleanIds.filter((id) => /^\d+$/.test(id));
    const nonUuidNonNumericIds = cleanIds.filter(
      (id) => !/^\d+$/.test(id) && !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(id)
    );

    const CHUNK_SIZE = 200;

    if (numericIds.length > 0) {
      for (let i = 0; i < numericIds.length; i += CHUNK_SIZE) {
        const chunk = numericIds
          .slice(i, i + CHUNK_SIZE)
          .map((id) => (Number.isSafeInteger(Number(id)) ? Number(id) : id));
        try {
          const { data, error } = await supabase
            .from('marathon_registrations')
            .select('*')
            .in('user_id', chunk);
          if (!error && data) {
            data.forEach((row: any) => {
              const key = String(row.user_id ?? '').trim();
              if (key) result.set(key, mapRow(row));
            });
          } else if (error) {
            console.warn('Supabase getRegistrationsByUserIds warning:', error);
          }
        } catch (err) {
          console.warn('Supabase getRegistrationsByUserIds error:', err);
        }
      }
    }

    if (nonUuidNonNumericIds.length > 0) {
      for (let i = 0; i < nonUuidNonNumericIds.length; i += CHUNK_SIZE) {
        const chunk = nonUuidNonNumericIds.slice(i, i + CHUNK_SIZE);
        try {
          const { data, error } = await supabase
            .from('marathon_registrations')
            .select('*')
            .in('user_id', chunk);
          if (!error && data) {
            data.forEach((row: any) => {
              const key = String(row.user_id ?? '').trim();
              if (key) result.set(key, mapRow(row));
            });
          }
        } catch (err) {
          console.warn('Supabase getRegistrationsByUserIds (string) error:', err);
        }
      }
    }

    return result;
  },

  /**
   * Reset local storage
   */
  resetSampleData() {
    try {
      localStorage.removeItem(STORAGE_KEY_TEAMS);
      localStorage.removeItem(STORAGE_KEY_MEMBERS);
      localStorage.removeItem(STORAGE_KEY_USER);
    } catch {}
  },

  /**
   * Lấy danh sách tất cả các đội
   */
  async getTeams(): Promise<Team[]> {
    const supabase = getSupabaseClient();
    if (supabase) {
      try {
        const { data, error } = await supabase
          .from('teams')
          .select('*')
          .order('created_at', { ascending: false });
        if (!error && data) {
          return data as Team[];
        }
      } catch (err) {
        console.warn('Supabase network error:', err);
      }
    }
    return loadLocalTeams().sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  },

  /**
   * Lấy 1 đội theo ID
   */
  async getTeamById(id: string): Promise<Team | null> {
    const supabase = getSupabaseClient();
    if (supabase) {
      try {
        const { data, error } = await supabase.from('teams').select('*').eq('id', id).maybeSingle();
        if (!error && data) {
          return data as Team;
        }
      } catch (e) {
        console.warn('Supabase getTeamById error:', e);
      }
    }
    const teams = loadLocalTeams();
    return teams.find((t) => t.id === id) || null;
  },

  /**
   * Lấy danh sách thành viên của 1 đội
   */
  async getTeamMembers(teamId: string): Promise<TeamMember[]> {
    const supabase = getSupabaseClient();
    if (supabase) {
      try {
        const { data, error } = await supabase
          .from('team_members')
          .select('*')
          .eq('team_id', teamId)
          .order('joined_at', { ascending: true });
        if (!error && data) {
          return (data as any[]).map((m) => ({
            ...m,
            gender: parseGender(m.gender ?? m.gioi_tinh),
          })) as TeamMember[];
        }
      } catch (e) {
        console.warn('Supabase getTeamMembers error:', e);
      }
    }
    const members = loadLocalMembers();
    return members
      .filter((m) => m.team_id === teamId)
      .sort((a, b) => new Date(a.joined_at).getTime() - new Date(b.joined_at).getTime());
  },

  /**
   * Lấy tất cả thành viên của toàn bộ các đội
   */
  async getAllMembers(): Promise<TeamMember[]> {
    const supabase = getSupabaseClient();
    if (supabase) {
      try {
        const { data, error } = await supabase.from('team_members').select('*');
        if (!error && data) {
          lastDbError = null;
          return (data as any[]).map((m) => ({
            ...m,
            gender: parseGender(m.gender ?? m.gioi_tinh),
          })) as TeamMember[];
        }
        if (error) {
          console.warn('Supabase getAllMembers warning:', error);
          lastDbError = { code: error.code, message: error.message, table: 'team_members' };
        }
      } catch (e: any) {
        console.warn('Supabase getAllMembers error:', e);
        lastDbError = { message: e?.message || 'Lỗi mạng khi tải team_members', table: 'team_members' };
      }
    }
    return loadLocalMembers();
  },

  getLastDbError() {
    return lastDbError;
  },

  /**
   * Tạo Đội mới và tự động thêm Đội trưởng vào bảng team_members
   */
  async createTeam(
    teamInput: {
      name: string;
      passcode: string;
      category: TeamCategory;
      captain_name: string;
      captain_phone: string;
      captain_email: string;
      user_id?: string;
    },
    captainMemberInput: {
      bib_number: string | null;
      gender: MemberGender;
      distance: string;
      role: MemberRole;
      user_id?: string;
    }
  ): Promise<{ team: Team; member: TeamMember }> {
    const currentUser = getCurrentUser();
    const teamId = generateUUID();
    const memberId = generateUUID();
    const now = new Date().toISOString();

    const captainUserId = (teamInput.user_id || captainMemberInput.user_id || currentUser.id || generateUUID()).trim();

    // 1 Vận động viên chỉ được tạo hoặc tham gia 1 đội duy nhất (định danh theo USER ID)
    const allExistingMembers = await this.getAllMembers();
    const existingMembership = captainUserId
      ? allExistingMembers.find((m) => m.user_id && String(m.user_id).trim() === captainUserId)
      : null;
    if (existingMembership) {
      const existingTeam = (await this.getTeams()).find((t) => t.id === existingMembership.team_id);
      const teamName = existingTeam ? existingTeam.name : 'đội khác';
      throw new Error(
        `Vận động viên "${teamInput.captain_name}" (Mã: ${captainUserId}) đã tham gia đội "${teamName}". Mỗi VĐV chỉ được tạo hoặc tham gia 1 đội duy nhất!`
      );
    }

    // Kiểm tra trùng tên đội
    const allTeams = await this.getTeams();
    if (allTeams.some((t) => t.name.trim().toLowerCase() === teamInput.name.trim().toLowerCase())) {
      throw new Error(`Tên đội "${teamInput.name}" đã tồn tại! Vui lòng chọn tên khác.`);
    }

    const newTeam: Team = {
      id: teamId,
      user_id: captainUserId,
      name: teamInput.name.trim(),
      passcode: teamInput.passcode.trim(),
      category: teamInput.category,
      captain_name: teamInput.captain_name.trim(),
      captain_phone: teamInput.captain_phone.trim(),
      captain_email: teamInput.captain_email.trim(),
      status: 'recruiting',
      created_at: now,
    };

    const newMember: TeamMember = {
      id: memberId,
      user_id: captainUserId,
      team_id: teamId,
      bib_number: captainMemberInput.bib_number?.trim() || null,
      full_name: `${teamInput.captain_name.trim()} (Đội trưởng)`,
      gender: parseGender(captainMemberInput.gender),
      distance: captainMemberInput.distance || teamInput.category,
      role: captainMemberInput.role,
      joined_at: now,
    };

    const supabase = getSupabaseClient();
    if (supabase) {
      const { error: teamErr } = await supabase.from('teams').insert([newTeam]);
      if (teamErr) {
        throw new Error(`Lỗi lưu vào Supabase teams: ${teamErr.message}`);
      }

      const { error: memErr } = await supabase.from('team_members').insert([newMember]);
      if (memErr) {
        throw new Error(`Lỗi lưu Đội trưởng vào team_members: ${memErr.message}`);
      }

      return { team: newTeam, member: newMember };
    }

    // Local DB fallback nếu không có Supabase
    const teams = loadLocalTeams();
    teams.unshift(newTeam);
    saveLocalTeams(teams);

    const members = loadLocalMembers();
    members.push(newMember);
    saveLocalMembers(members);

    return { team: newTeam, member: newMember };
  },

  /**
   * Tham gia đội đua
   */
  async joinTeam(
    arg1:
      | string
      | {
          teamId: string;
          userId?: string;
          fullName: string;
          gender: MemberGender;
          distance: string;
          role: MemberRole;
          bibNumber?: string | null;
          passcode?: string;
          photoUrl?: string | null;
        },
    arg2?: string,
    arg3?: {
      full_name: string;
      bib_number?: string | null;
      gender: MemberGender;
      distance: string;
      role: MemberRole;
      user_id?: string;
      photo_url?: string | null;
    }
  ): Promise<TeamMember> {
    let teamId: string;
    let userId: string;
    let fullName: string;
    let gender: MemberGender;
    let distance: string;
    let role: MemberRole;
    let bibNumber: string | null = null;
    let passcode: string | null = null;
    let photoUrl: string | null = null;

    if (typeof arg1 === 'object') {
      teamId = arg1.teamId;
      userId = arg1.userId || generateUUID();
      fullName = arg1.fullName;
      gender = parseGender(arg1.gender);
      distance = arg1.distance;
      role = arg1.role;
      bibNumber = arg1.bibNumber || null;
      passcode = arg1.passcode || null;
      photoUrl = arg1.photoUrl || null;
    } else {
      teamId = arg1;
      passcode = arg2 || null;
      userId = arg3?.user_id || generateUUID();
      fullName = arg3?.full_name || '';
      gender = parseGender(arg3?.gender || 'Nam');
      distance = arg3?.distance || '42km';
      role = arg3?.role || 'official';
      bibNumber = arg3?.bib_number || null;
      photoUrl = arg3?.photo_url || null;
    }

    const team = await this.getTeamById(teamId);
    if (!team) {
      throw new Error('Đội đua không tồn tại hoặc đã bị xóa.');
    }

    if (team.status === 'locked') {
      throw new Error('Đội đua này đã bị khóa sổ danh sách thi đấu, không nhận thêm VĐV.');
    }

    if (passcode && passcode.trim().toUpperCase() !== team.passcode.trim().toUpperCase()) {
      throw new Error('Mật khẩu nhóm (Passcode) không chính xác.');
    }

    const currentMembers = await this.getTeamMembers(teamId);

    const quotaCheck = validateSlotAvailability(currentMembers, gender, role);
    if (!quotaCheck.valid) {
      throw new Error(quotaCheck.error);
    }

    // 1 Vận động viên chỉ được tham gia 1 nhóm duy nhất (kiểm tra toàn hệ thống theo USER ID)
    const allMembers = await this.getAllMembers();
    const targetUserId = String(userId || '').trim();
    const existingMembership = targetUserId
      ? allMembers.find((m) => m.user_id && String(m.user_id).trim() === targetUserId)
      : null;
    if (existingMembership) {
      const allTeams = await this.getTeams();
      const existingTeam = allTeams.find((t) => t.id === existingMembership.team_id);
      const tName = existingTeam ? existingTeam.name : 'đội khác';
      throw new Error(
        `Vận động viên "${fullName}" (Mã: ${userId}) đã tham gia đội "${tName}". Mỗi VĐV chỉ được tham gia 1 đội duy nhất!`
      );
    }

    const memberId = generateUUID();
    const cleanPhotoUrl = (photoUrl || '').trim();
    const newMember: TeamMember = {
      id: memberId,
      user_id: userId,
      team_id: teamId,
      bib_number: bibNumber,
      full_name: fullName.trim(),
      gender,
      distance: distance || team.category,
      role,
      ...(cleanPhotoUrl ? { photo_url: cleanPhotoUrl } : {}),
      joined_at: new Date().toISOString(),
    };

    const nextMembers = [...currentMembers, newMember];
    const teamNowCompleted = isTeamCompleted(nextMembers);

    const supabase = getSupabaseClient();
    if (supabase) {
      const { error } = await supabase.from('team_members').insert([newMember]);
      if (error) {
        throw new Error(`Lỗi Supabase khi lưu thành viên: ${error.message}`);
      }

      if (teamNowCompleted && team.status === 'recruiting') {
        await supabase.from('teams').update({ status: 'completed' }).eq('id', teamId);
      } else if (!teamNowCompleted && team.status === 'completed') {
        await supabase.from('teams').update({ status: 'recruiting' }).eq('id', teamId);
      }
      return newMember;
    }

    const members = loadLocalMembers();
    members.push(newMember);
    saveLocalMembers(members);

    if (teamNowCompleted && team.status === 'recruiting') {
      const teams = loadLocalTeams();
      const t = teams.find((item) => item.id === teamId);
      if (t) {
        t.status = 'completed';
        saveLocalTeams(teams);
      }
    } else if (!teamNowCompleted && team.status === 'completed') {
      const teams = loadLocalTeams();
      const t = teams.find((item) => item.id === teamId);
      if (t) {
        t.status = 'recruiting';
        saveLocalTeams(teams);
      }
    }

    return newMember;
  },

  /**
   * Loại thành viên khỏi đội (Xóa trong team_members & tự động cập nhật trạng thái đội nếu < 18 VĐV)
   */
  async kickMember(teamId: string, memberId: string): Promise<boolean> {
    const supabase = getSupabaseClient();
    if (supabase) {
      const { data: deletedRows, error } = await supabase
        .from('team_members')
        .delete()
        .eq('id', memberId)
        .select('id');

      if (error) {
        throw new Error(`Không thể xóa thành viên trên Supabase: ${error.message}`);
      }

      // Nếu trả về rỗng, kiểm tra xem dòng có còn tồn tại do bị RLS chặn hay không
      if (!deletedRows || deletedRows.length === 0) {
        const { data: stillExists } = await supabase
          .from('team_members')
          .select('id')
          .eq('id', memberId)
          .maybeSingle();
        if (stillExists) {
          throw new Error(
            'Không có quyền xóa bản ghi trong bảng team_members trên Supabase (kiểm tra RLS Policy DELETE).'
          );
        }
      }

      // Kiểm tra lại điều kiện hoàn thành (đủ 15 chính thức & 100% ảnh) sau khi loại thành viên
      try {
        const remainingMembers = await this.getTeamMembers(teamId);
        const stillCompleted = isTeamCompleted(remainingMembers);
        if (stillCompleted) {
          await supabase
            .from('teams')
            .update({ status: 'completed' })
            .eq('id', teamId)
            .eq('status', 'recruiting');
        } else {
          await supabase
            .from('teams')
            .update({ status: 'recruiting' })
            .eq('id', teamId)
            .eq('status', 'completed');
        }
      } catch {}

      // Đồng bộ xóa trong localStorage nếu có cache
      try {
        const localMembers = loadLocalMembers();
        if (localMembers.some((m) => m.id === memberId)) {
          saveLocalMembers(localMembers.filter((m) => m.id !== memberId));
        }
      } catch {}

      return true;
    }

    const members = loadLocalMembers();
    const filtered = members.filter((m) => m.id !== memberId);
    saveLocalMembers(filtered);

    const remaining = filtered.filter((m) => m.team_id === teamId);
    const stillCompleted = isTeamCompleted(remaining);
    const teams = loadLocalTeams();
    const t = teams.find((item) => item.id === teamId);
    if (t) {
      if (stillCompleted && t.status === 'recruiting') {
        t.status = 'completed';
        saveLocalTeams(teams);
      } else if (!stillCompleted && t.status === 'completed') {
        t.status = 'recruiting';
        saveLocalTeams(teams);
      }
    }

    return true;
  },

  /**
   * Xóa toàn bộ đội (Xóa đội trong teams - tự động xử lý cascade hoặc xóa team_members trước nếu cần)
   */
  async deleteTeam(teamId: string): Promise<boolean> {
    const supabase = getSupabaseClient();
    if (supabase) {
      // Thử xóa bảng teams trước để tránh trường hợp bị chặn RLS trên teams mà đã lỡ xóa hết team_members
      let { data: deletedTeams, error: teamError } = await supabase
        .from('teams')
        .delete()
        .eq('id', teamId)
        .select('id');

      // Nếu bảng team_members không bật ON DELETE CASCADE và báo lỗi Foreign Key (23503), xóa team_members trước rồi xóa teams
      if (
        teamError &&
        (teamError.code === '23503' || /foreign key/i.test(teamError.message || ''))
      ) {
        const { error: membersError } = await supabase
          .from('team_members')
          .delete()
          .eq('team_id', teamId);

        if (membersError) {
          throw new Error(`Lỗi khi xóa danh sách thành viên của đội: ${membersError.message}`);
        }

        const retry = await supabase
          .from('teams')
          .delete()
          .eq('id', teamId)
          .select('id');

        deletedTeams = retry.data;
        teamError = retry.error;
      }

      if (teamError) {
        throw new Error(`Không thể xóa đội trên Supabase: ${teamError.message}`);
      }

      if (!deletedTeams || deletedTeams.length === 0) {
        const { data: stillExists } = await supabase
          .from('teams')
          .select('id')
          .eq('id', teamId)
          .maybeSingle();
        if (stillExists) {
          throw new Error(
            'Supabase đang chặn quyền DELETE trên bảng "teams" (thiếu RLS Policy DELETE cho tài khoản Admin đã đăng nhập). Vui lòng chạy lệnh cấp quyền DELETE trong SQL Editor của Supabase.'
          );
        }
      }

      // Đảm bảo dọn sạch mọi thành viên còn sót nếu DB chưa bật cascade
      try {
        await supabase.from('team_members').delete().eq('team_id', teamId);
      } catch {}

      // Đồng bộ localStorage nếu có
      try {
        saveLocalMembers(loadLocalMembers().filter((m) => m.team_id !== teamId));
        saveLocalTeams(loadLocalTeams().filter((t) => t.id !== teamId));
      } catch {}

      return true;
    }

    const members = loadLocalMembers().filter((m) => m.team_id !== teamId);
    saveLocalMembers(members);
    const teams = loadLocalTeams().filter((t) => t.id !== teamId);
    saveLocalTeams(teams);
    return true;
  },

  /**
   * Đội trưởng tự xóa nhóm (Xác minh passcode qua RPC bảo mật hoặc delete trực tiếp nếu RLS cho phép)
   */
  async deleteTeamByCaptain(teamId: string, passcode: string): Promise<boolean> {
    const cleanPass = (passcode || '').trim().toUpperCase();
    if (!cleanPass) {
      throw new Error('Vui lòng cung cấp mật khẩu nhóm (Passcode) hợp lệ để xóa nhóm.');
    }

    const supabase = getSupabaseClient();
    if (supabase) {
      // 1. Kiểm tra passcode khớp với dữ liệu team hiện tại
      const { data: teamRow, error: fetchErr } = await supabase
        .from('teams')
        .select('id, passcode')
        .eq('id', teamId)
        .maybeSingle();

      if (fetchErr) {
        throw new Error(`Không thể xác minh thông tin nhóm: ${fetchErr.message}`);
      }
      if (!teamRow) {
        throw new Error('Nhóm không tồn tại hoặc đã bị xóa trước đó.');
      }
      if (String(teamRow.passcode || '').trim().toUpperCase() !== cleanPass) {
        throw new Error('Mật khẩu nhóm (Passcode) không chính xác.');
      }

      // 2. Thử gọi RPC SECURITY DEFINER `captain_delete_team` nếu đã thiết lập trên Supabase
      const { data: rpcData, error: rpcError } = await supabase.rpc('captain_delete_team', {
        p_team_id: teamId,
        p_passcode: cleanPass,
      });

      if (!rpcError && rpcData !== false) {
        try {
          saveLocalMembers(loadLocalMembers().filter((m) => m.team_id !== teamId));
          saveLocalTeams(loadLocalTeams().filter((t) => t.id !== teamId));
        } catch {}
        return true;
      }

      // Nếu hàm RPC chưa được tạo trên Supabase, fallback sang delete trực tiếp
      const rpcMissing =
        rpcError &&
        (rpcError.code === 'PGRST202' ||
          rpcError.code === '42883' ||
          /could not find the function|does not exist/i.test(rpcError.message || ''));

      if (rpcError && !rpcMissing) {
        throw new Error(rpcError.message || 'Không thể xóa nhóm qua hệ thống.');
      }

      try {
        return await this.deleteTeam(teamId);
      } catch (delErr: any) {
        const msg = delErr?.message || '';
        if (/RLS|DELETE|quyền/i.test(msg)) {
          throw new Error(
            'Supabase đang chặn quyền xóa nhóm từ trang Đội trưởng (do RLS chỉ mở cho Admin). Vui lòng chạy hàm RPC captain_delete_team trong SQL Editor của Supabase.'
          );
        }
        throw delErr;
      }
    }

    const localTeams = loadLocalTeams();
    const target = localTeams.find((t) => t.id === teamId);
    if (!target) throw new Error('Không tìm thấy nhóm.');
    if (String(target.passcode || '').trim().toUpperCase() !== cleanPass) {
      throw new Error('Mật khẩu nhóm (Passcode) không chính xác.');
    }
    saveLocalMembers(loadLocalMembers().filter((m) => m.team_id !== teamId));
    saveLocalTeams(localTeams.filter((t) => t.id !== teamId));
    return true;
  },

  /**
   * Đổi vai trò chính thức <-> dự bị (khi slot đích còn trống)
   */
  async toggleMemberRole(teamId: string, memberId: string): Promise<TeamMember> {
    const members = await this.getTeamMembers(teamId);
    const target = members.find((m) => m.id === memberId);
    if (!target) throw new Error('Không tìm thấy thông tin thành viên.');

    const check = canSwitchRole(target, members);
    if (!check.canSwitch) {
      throw new Error(check.error || 'Không thể chuyển đổi vai trò do quy định giới hạn slot.');
    }
    if (check.requiresSwap) {
      throw new Error('Suất đích đã đầy. Vui lòng chọn VĐV cùng giới tính để hoán đổi vai trò 1–1.');
    }

    const newRole = check.targetRole;

    const supabase = getSupabaseClient();
    if (supabase) {
      const { data, error } = await supabase
        .from('team_members')
        .update({ role: newRole })
        .eq('id', memberId)
        .eq('team_id', teamId)
        .select()
        .single();

      if (error || !data) {
        throw new Error(error?.message || 'Không thể cập nhật vai trò thành viên trên Supabase.');
      }

      try {
        const updatedMembers = await this.getTeamMembers(teamId);
        const completed = isTeamCompleted(updatedMembers);
        await supabase
          .from('teams')
          .update({ status: completed ? 'completed' : 'recruiting' })
          .eq('id', teamId)
          .neq('status', 'locked');
      } catch {}

      return {
        ...(data as any),
        gender: parseGender((data as any).gender ?? (data as any).gioi_tinh),
      } as TeamMember;
    }

    const allMembers = loadLocalMembers();
    const m = allMembers.find((item) => item.id === memberId);
    if (m) {
      m.role = newRole;
      saveLocalMembers(allMembers);
      return m;
    }
    target.role = newRole;
    return target;
  },

  /**
   * Hoán đổi vai trò 1-1 giữa 2 thành viên cùng giới tính (Chính thức <-> Dự bị)
   */
  async swapMemberRoles(
    teamId: string,
    firstMemberId: string,
    secondMemberId: string
  ): Promise<{ first: TeamMember; second: TeamMember }> {
    if (firstMemberId === secondMemberId) {
      throw new Error('Không thể hoán đổi cùng một vận động viên.');
    }

    const members = await this.getTeamMembers(teamId);
    const first = members.find((m) => m.id === firstMemberId);
    const second = members.find((m) => m.id === secondMemberId);

    if (!first || !second) {
      throw new Error('Không tìm thấy thông tin thành viên cần hoán đổi.');
    }
    if (parseGender(first.gender) !== parseGender(second.gender)) {
      throw new Error('Chỉ có thể hoán đổi vai trò giữa hai VĐV cùng giới tính để giữ nguyên cơ cấu đội.');
    }
    if (first.role === second.role) {
      throw new Error('Hai VĐV đang ở cùng một vai trò, không thể hoán đổi.');
    }

    const firstOriginalRole = first.role;
    const secondOriginalRole = second.role;
    const firstNewRole: MemberRole = secondOriginalRole;
    const secondNewRole: MemberRole = firstOriginalRole;

    const supabase = getSupabaseClient();
    if (supabase) {
      const { data: firstData, error: firstErr } = await supabase
        .from('team_members')
        .update({ role: firstNewRole })
        .eq('id', first.id)
        .eq('team_id', teamId)
        .select()
        .single();

      if (firstErr || !firstData) {
        throw new Error(firstErr?.message || 'Không thể cập nhật vai trò VĐV thứ nhất trên Supabase.');
      }

      const { data: secondData, error: secondErr } = await supabase
        .from('team_members')
        .update({ role: secondNewRole })
        .eq('id', second.id)
        .eq('team_id', teamId)
        .select()
        .single();

      if (secondErr || !secondData) {
        // Rollback VĐV thứ nhất nếu cập nhật VĐV thứ hai thất bại
        try {
          await supabase
            .from('team_members')
            .update({ role: firstOriginalRole })
            .eq('id', first.id)
            .eq('team_id', teamId);
        } catch {}
        throw new Error(secondErr?.message || 'Không thể cập nhật vai trò VĐV thứ hai trên Supabase.');
      }

      try {
        const localMembers = loadLocalMembers();
        let touched = false;
        localMembers.forEach((item) => {
          if (item.id === first.id) {
            item.role = firstNewRole;
            touched = true;
          } else if (item.id === second.id) {
            item.role = secondNewRole;
            touched = true;
          }
        });
        if (touched) saveLocalMembers(localMembers);
      } catch {}

      return {
        first: {
          ...(firstData as any),
          gender: parseGender((firstData as any).gender ?? (firstData as any).gioi_tinh),
        } as TeamMember,
        second: {
          ...(secondData as any),
          gender: parseGender((secondData as any).gender ?? (secondData as any).gioi_tinh),
        } as TeamMember,
      };
    }

    const allMembers = loadLocalMembers();
    const localFirst = allMembers.find((item) => item.id === first.id);
    const localSecond = allMembers.find((item) => item.id === second.id);
    if (localFirst) localFirst.role = firstNewRole;
    if (localSecond) localSecond.role = secondNewRole;
    saveLocalMembers(allMembers);

    return {
      first: localFirst || { ...first, role: firstNewRole },
      second: localSecond || { ...second, role: secondNewRole },
    };
  },

  /**
   * Lưu link ảnh cá nhân VĐV (từ Google Drive) vào cột photo_url của team_members
   */
  async updateMemberPhoto(teamId: string, memberId: string, photoUrl: string): Promise<TeamMember> {
    const cleanUrl = (photoUrl || '').trim();
    if (!cleanUrl) {
      throw new Error('Link ảnh không hợp lệ.');
    }

    const supabase = getSupabaseClient();
    if (supabase) {
      const { data, error } = await supabase
        .from('team_members')
        .update({ photo_url: cleanUrl })
        .eq('id', memberId)
        .eq('team_id', teamId)
        .select()
        .maybeSingle();

      if (error) {
        console.error('updateMemberPhoto error:', error);
        throw new Error('Không thể lưu ảnh vào hệ thống. Vui lòng thử lại sau.');
      }

      if (!data) {
        console.error('updateMemberPhoto: 0 rows updated (check RLS UPDATE policy on team_members)');
        throw new Error('Không thể cập nhật ảnh cho thành viên này. Vui lòng thử lại sau.');
      }

      try {
        const localMembers = loadLocalMembers();
        const idx = localMembers.findIndex((m) => m.id === memberId);
        if (idx >= 0) {
          localMembers[idx] = { ...localMembers[idx], photo_url: cleanUrl };
          saveLocalMembers(localMembers);
        }
      } catch {}

      // Nếu đội đã đủ 18 VĐV và toàn bộ đã có ảnh -> tự động chuyển sang trạng thái completed
      try {
        const updatedMembers = await this.getTeamMembers(teamId);
        if (isTeamCompleted(updatedMembers)) {
          await supabase
            .from('teams')
            .update({ status: 'completed' })
            .eq('id', teamId)
            .eq('status', 'recruiting');
        }
      } catch {}

      return {
        ...(data as any),
        gender: parseGender((data as any).gender ?? (data as any).gioi_tinh),
      } as TeamMember;
    }

    const allMembers = loadLocalMembers();
    const m = allMembers.find((item) => item.id === memberId && item.team_id === teamId);
    if (!m) {
      throw new Error('Không tìm thấy thông tin thành viên.');
    }
    m.photo_url = cleanUrl;
    saveLocalMembers(allMembers);

    const teamMembers = allMembers.filter((item) => item.team_id === teamId);
    if (isTeamCompleted(teamMembers)) {
      const teams = loadLocalTeams();
      const t = teams.find((item) => item.id === teamId);
      if (t && t.status === 'recruiting') {
        t.status = 'completed';
        saveLocalTeams(teams);
      }
    }

    return m;
  },

  /**
   * Cập nhật trạng thái đội
   */
  async updateTeamStatus(teamId: string, status: TeamStatus): Promise<Team> {
    const supabase = getSupabaseClient();
    if (supabase) {
      try {
        const { data, error } = await supabase
          .from('teams')
          .update({ status })
          .eq('id', teamId)
          .select()
          .single();
        if (!error && data) return data as Team;
      } catch (e) {
        console.warn('Supabase updateTeamStatus error:', e);
      }
    }

    const teams = loadLocalTeams();
    const t = teams.find((item) => item.id === teamId);
    if (!t) throw new Error('Đội không tồn tại.');
    t.status = status;
    saveLocalTeams(teams);
    return t;
  },

  /**
   * Lấy cấu hình ON/OFF các nút & tính năng trên hệ thống (bảng app_settings)
   */
  async getFeatureFlags(): Promise<FeatureFlags> {
    const loadLocal = (): FeatureFlags => {
      try {
        const raw = localStorage.getItem(STORAGE_KEY_FEATURE_FLAGS);
        if (!raw) return { ...DEFAULT_FEATURE_FLAGS };
        const parsed = JSON.parse(raw);
        return {
          allow_create_team: parsed.allow_create_team !== false,
          allow_join_team: parsed.allow_join_team !== false,
          allow_kick_member: parsed.allow_kick_member !== false,
          allow_switch_role: parsed.allow_switch_role !== false,
          updated_at: parsed.updated_at,
        };
      } catch {
        return { ...DEFAULT_FEATURE_FLAGS };
      }
    };

    const supabase = getSupabaseClient();
    if (supabase) {
      try {
        const { data, error } = await supabase
          .from('app_settings')
          .select('allow_create_team, allow_join_team, allow_kick_member, allow_switch_role, updated_at')
          .eq('id', 'default')
          .maybeSingle();

        if (!error && data) {
          const flags: FeatureFlags = {
            allow_create_team: data.allow_create_team !== false,
            allow_join_team: data.allow_join_team !== false,
            allow_kick_member: data.allow_kick_member !== false,
            allow_switch_role: data.allow_switch_role !== false,
            updated_at: data.updated_at,
          };
          try {
            localStorage.setItem(STORAGE_KEY_FEATURE_FLAGS, JSON.stringify(flags));
          } catch {}
          return flags;
        }
      } catch (e) {
        console.warn('getFeatureFlags fallback to defaults:', e);
      }
    }

    return loadLocal();
  },

  /**
   * Cập nhật cấu hình ON/OFF các nút & tính năng từ trang Admin
   */
  async updateFeatureFlags(patch: Partial<FeatureFlags>): Promise<FeatureFlags> {
    const current = await this.getFeatureFlags();
    const nextFlags: FeatureFlags = {
      allow_create_team: patch.allow_create_team ?? current.allow_create_team,
      allow_join_team: patch.allow_join_team ?? current.allow_join_team,
      allow_kick_member: patch.allow_kick_member ?? current.allow_kick_member,
      allow_switch_role: patch.allow_switch_role ?? current.allow_switch_role,
      updated_at: new Date().toISOString(),
    };

    const supabase = getSupabaseClient();
    if (supabase) {
      const { data, error } = await supabase
        .from('app_settings')
        .upsert(
          {
            id: 'default',
            allow_create_team: nextFlags.allow_create_team,
            allow_join_team: nextFlags.allow_join_team,
            allow_kick_member: nextFlags.allow_kick_member,
            allow_switch_role: nextFlags.allow_switch_role,
            updated_at: nextFlags.updated_at,
          },
          { onConflict: 'id' }
        )
        .select('allow_create_team, allow_join_team, allow_kick_member, allow_switch_role, updated_at')
        .single();

      if (error) {
        throw new Error(`Không thể lưu cấu hình lên Supabase: ${error.message}`);
      }

      const saved: FeatureFlags = {
        allow_create_team: data.allow_create_team !== false,
        allow_join_team: data.allow_join_team !== false,
        allow_kick_member: data.allow_kick_member !== false,
        allow_switch_role: data.allow_switch_role !== false,
        updated_at: data.updated_at,
      };
      try {
        localStorage.setItem(STORAGE_KEY_FEATURE_FLAGS, JSON.stringify(saved));
      } catch {}
      return saved;
    }

    try {
      localStorage.setItem(STORAGE_KEY_FEATURE_FLAGS, JSON.stringify(nextFlags));
    } catch {}
    return nextFlags;
  },

  /**
   * Lấy bảng xếp hạng đồng đội từ view public.team_ranking trên Supabase
   */
  async getTeamRanking(): Promise<TeamRankingRow[]> {
    const supabase = getSupabaseClient();
    if (!supabase) {
      throw new Error('Chưa cấu hình kết nối Supabase.');
    }

    const { data, error } = await supabase
      .from('team_ranking')
      .select(
        'team_id, team_name, category, official_count, finished_count, dnf_count, dns_count, dnq_count, pending_count, raw_points, total_points, total_chiptime_seconds, is_disqualified, rank_in_category'
      )
      .order('category', { ascending: false })
      .order('is_disqualified', { ascending: true })
      .order('total_points', { ascending: false })
      .order('dnf_count', { ascending: true })
      .order('total_chiptime_seconds', { ascending: true });

    if (error) {
      throw new Error(`Không thể tải bảng xếp hạng từ Supabase: ${error.message}`);
    }

    return (data || []).map((row: any) => ({
      team_id: String(row.team_id),
      team_name: String(row.team_name ?? ''),
      category: (String(row.category ?? '42km').toLowerCase().includes('21') ? '21km' : '42km') as TeamCategory,
      official_count: Number(row.official_count ?? 0),
      finished_count: Number(row.finished_count ?? 0),
      dnf_count: Number(row.dnf_count ?? 0),
      dns_count: Number(row.dns_count ?? 0),
      dnq_count: Number(row.dnq_count ?? 0),
      pending_count: Number(row.pending_count ?? 0),
      raw_points: Number(row.raw_points ?? 0),
      total_points: Number(row.total_points ?? 0),
      total_chiptime_seconds: Number(row.total_chiptime_seconds ?? 0),
      is_disqualified: Boolean(row.is_disqualified),
      rank_in_category: row.rank_in_category === null || row.rank_in_category === undefined ? null : Number(row.rank_in_category),
    }));
  },

  /**
   * Lấy kết quả chạy theo danh sách BIB (chia batch 200 BIB để không bị giới hạn 1,000 dòng của PostgREST)
   */
  async getRaceResultsByBibs(bibs: string[]): Promise<Map<string, RaceResult>> {
    const resultMap = new Map<string, RaceResult>();
    const supabase = getSupabaseClient();
    if (!supabase) return resultMap;

    const cleanBibs = Array.from(
      new Set(bibs.map((b) => String(b ?? '').trim()).filter(Boolean))
    );
    if (cleanBibs.length === 0) return resultMap;

    const CHUNK_SIZE = 200;
    const chunks: string[][] = [];
    for (let i = 0; i < cleanBibs.length; i += CHUNK_SIZE) {
      chunks.push(cleanBibs.slice(i, i + CHUNK_SIZE));
    }

    await Promise.all(
      chunks.map(async (chunk) => {
        const { data, error } = await supabase
          .from('race_results')
          .select('bib_number, chiptime, chiptime_seconds, status, updated_at')
          .in('bib_number', chunk);

        if (error) {
          throw new Error(`Không thể tải kết quả thi đấu từ Supabase: ${error.message}`);
        }

        for (const row of data || []) {
          const bib = String(row.bib_number ?? '').trim();
          if (!bib) continue;
          resultMap.set(bib, {
            bib_number: bib,
            chiptime: row.chiptime ?? null,
            chiptime_seconds:
              row.chiptime_seconds === null || row.chiptime_seconds === undefined
                ? null
                : Number(row.chiptime_seconds),
            status: row.status ?? '',
            updated_at: row.updated_at ?? null,
          });
        }
      })
    );

    return resultMap;
  },

  /**
   * Gọi Edge Function sync-race-results để đồng bộ ngay dữ liệu mới nhất từ RaceResult API về Supabase
   */
  async triggerRaceResultsSync(): Promise<{
    ok: boolean;
    total_synced?: number;
    valid_times?: number;
    updated_at?: string;
    error?: string;
  }> {
    const { url } = getStoredSupabaseConfig();
    if (!url) {
      throw new Error('Chưa cấu hình URL Supabase.');
    }

    const cleanUrl = url.trim().replace(/\/+$/, '');
    const res = await fetch(`${cleanUrl}/functions/v1/sync-race-results`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    });

    let payload: any = null;
    try {
      payload = await res.json();
    } catch {
      payload = null;
    }

    if (!res.ok) {
      throw new Error(payload?.error || `Đồng bộ thất bại (HTTP ${res.status}).`);
    }

    return payload || { ok: true };
  },
};
