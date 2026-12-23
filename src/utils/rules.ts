import { MemberGender, MemberRole, TeamMember, TeamQuotaBreakdown } from '../types';

export const MAX_TOTAL = 18;
export const MAX_OFFICIAL = 15;
export const MAX_RESERVE = 3;
export const MAX_OFFICIAL_MALE = 10;
export const MAX_OFFICIAL_FEMALE = 5;
export const MAX_RESERVE_MALE = 2;
export const MAX_RESERVE_FEMALE = 1;

/**
 * Chuẩn hóa giới tính từ database (M/m/male/nam -> 'Nam', F/f/female/nu/nữ -> 'Nữ')
 */
export function parseGender(raw: any): MemberGender {
  if (raw === null || raw === undefined) return 'Nam';
  const str = String(raw).trim().toLowerCase();
  if (!str) return 'Nam';

  // Kiểm tra các định dạng Nữ: F, Female, Nữ, Nu, Woman, W, 2
  if (
    str === 'f' ||
    str === 'female' ||
    str === 'w' ||
    str === 'woman' ||
    str === 'nu' ||
    str === 'nữ' ||
    str === '2' ||
    str.startsWith('f') ||
    str.includes('nữ') ||
    str.includes('nu') ||
    str.includes('female')
  ) {
    return 'Nữ';
  }

  // Mặc định là Nam (M, Male, Nam, 1...)
  return 'Nam';
}

/**
 * Calculates current quota breakdown for a squad of marathon runners
 */
export function calculateQuota(members: TeamMember[]): TeamQuotaBreakdown {
  let officialMale = 0;
  let officialFemale = 0;
  let reserveMale = 0;
  let reserveFemale = 0;

  for (const m of members) {
    const g = parseGender(m.gender);
    if (m.role === 'official') {
      if (g === 'Nam') officialMale++;
      else if (g === 'Nữ') officialFemale++;
    } else if (m.role === 'reserve') {
      if (g === 'Nam') reserveMale++;
      else if (g === 'Nữ') reserveFemale++;
    }
  }

  const officialCount = officialMale + officialFemale;
  const reserveCount = reserveMale + reserveFemale;
  const total = members.length;

  return {
    total,
    officialCount,
    reserveCount,

    officialMale,
    officialFemale,
    reserveMale,
    reserveFemale,

    maxTotal: MAX_TOTAL,
    maxOfficialMale: MAX_OFFICIAL_MALE,
    maxOfficialFemale: MAX_OFFICIAL_FEMALE,
    maxReserveMale: MAX_RESERVE_MALE,
    maxReserveFemale: MAX_RESERVE_FEMALE,

    remOfficialMale: Math.max(0, MAX_OFFICIAL_MALE - officialMale),
    remOfficialFemale: Math.max(0, MAX_OFFICIAL_FEMALE - officialFemale),
    remReserveMale: Math.max(0, MAX_RESERVE_MALE - reserveMale),
    remReserveFemale: Math.max(0, MAX_RESERVE_FEMALE - reserveFemale),
    remTotal: Math.max(0, MAX_TOTAL - total),

    isFull: total >= MAX_TOTAL,
  };
}

/**
 * Đếm số thành viên đã upload ảnh xác nhận (CCCD / Passport)
 */
export function countMembersWithPhoto(members: TeamMember[]): number {
  return members.filter((m) => Boolean(m.photo_url && m.photo_url.trim())).length;
}

/**
 * Kiểm tra đội đã đủ 15 thành viên chính thức (10 Nam + 5 Nữ) hay chưa.
 * Thành viên dự bị (tối đa 3 người) là tùy chọn, không bắt buộc.
 */
export function hasFullOfficialSquad(members: TeamMember[]): boolean {
  const quota = calculateQuota(members);
  return quota.officialMale >= MAX_OFFICIAL_MALE && quota.officialFemale >= MAX_OFFICIAL_FEMALE;
}

/**
 * Một nhóm được coi là "Hoàn thành" khi đủ 15 VĐV chính thức (10 Nam + 5 Nữ)
 * VÀ toàn bộ thành viên hiện có trong nhóm đều đã upload ảnh xác nhận (CCCD / Passport).
 * Việc thêm tối đa 3 VĐV dự bị là tùy chọn (không bắt buộc).
 */
export function isTeamCompleted(members: TeamMember[]): boolean {
  if (!hasFullOfficialSquad(members)) return false;
  return countMembersWithPhoto(members) >= members.length;
}

/**
 * Strict validation rule check before joining or inserting a member
 */
export function validateSlotAvailability(
  members: TeamMember[],
  gender: MemberGender,
  role: MemberRole
): { valid: boolean; error?: string } {
  const quota = calculateQuota(members);
  const g = parseGender(gender);

  if (quota.total >= MAX_TOTAL) {
    return {
      valid: false,
      error: `Đội đã đạt quy mô tối đa 18 thành viên (Đã có ${quota.total}/18). Không thể tiếp nhận thêm VĐV.`,
    };
  }

  if (role === 'official') {
    if (g === 'Nam') {
      if (quota.officialMale >= MAX_OFFICIAL_MALE) {
        return {
          valid: false,
          error: `Slot Nam chính thức đã đầy (${quota.officialMale}/${MAX_OFFICIAL_MALE}). Vui lòng chọn Slot Dự bị (hiện còn ${quota.remReserveMale} slot Nam dự bị).`,
        };
      }
    } else {
      if (quota.officialFemale >= MAX_OFFICIAL_FEMALE) {
        return {
          valid: false,
          error: `Slot Nữ chính thức đã đầy (${quota.officialFemale}/${MAX_OFFICIAL_FEMALE}). Vui lòng chọn Slot Dự bị (hiện còn ${quota.remReserveFemale} slot Nữ dự bị).`,
        };
      }
    }
  } else {
    // reserve
    if (g === 'Nam') {
      if (quota.reserveMale >= MAX_RESERVE_MALE) {
        return {
          valid: false,
          error: `Slot Nam dự bị đã đầy (${quota.reserveMale}/${MAX_RESERVE_MALE}).`,
        };
      }
    } else {
      if (quota.reserveFemale >= MAX_RESERVE_FEMALE) {
        return {
          valid: false,
          error: `Slot Nữ dự bị đã đầy (${quota.reserveFemale}/${MAX_RESERVE_FEMALE}).`,
        };
      }
    }
  }

  return { valid: true };
}

/**
 * Check if a member can switch role (official <-> reserve),
 * or requires a 1-1 swap with a same-gender member in the opposite role when target slot is full.
 */
export function canSwitchRole(
  member: TeamMember,
  allMembers: TeamMember[]
): {
  canSwitch: boolean;
  requiresSwap: boolean;
  swapCandidates: TeamMember[];
  targetRole: MemberRole;
  error?: string;
} {
  const targetRole: MemberRole = member.role === 'official' ? 'reserve' : 'official';

  // Exclude current member when testing slot in new role
  const otherMembers = allMembers.filter((m) => m.id !== member.id);
  const quota = calculateQuota(otherMembers);
  const g = parseGender(member.gender);
  const swapCandidates = otherMembers.filter(
    (m) => parseGender(m.gender) === g && m.role === targetRole
  );

  if (targetRole === 'official') {
    const officialLimit = g === 'Nam' ? MAX_OFFICIAL_MALE : MAX_OFFICIAL_FEMALE;
    const currentOfficial = g === 'Nam' ? quota.officialMale : quota.officialFemale;

    if (currentOfficial >= officialLimit) {
      if (swapCandidates.length > 0) {
        return {
          canSwitch: true,
          requiresSwap: true,
          swapCandidates,
          targetRole,
        };
      }
      return {
        canSwitch: false,
        requiresSwap: false,
        swapCandidates: [],
        targetRole,
        error: `Không thể nâng lên Chính thức: Đã đủ ${officialLimit} ${g} chính thức.`,
      };
    }
  } else {
    const reserveLimit = g === 'Nam' ? MAX_RESERVE_MALE : MAX_RESERVE_FEMALE;
    const currentReserve = g === 'Nam' ? quota.reserveMale : quota.reserveFemale;

    if (currentReserve >= reserveLimit) {
      if (swapCandidates.length > 0) {
        return {
          canSwitch: true,
          requiresSwap: true,
          swapCandidates,
          targetRole,
        };
      }
      return {
        canSwitch: false,
        requiresSwap: false,
        swapCandidates: [],
        targetRole,
        error: `Không thể hạ xuống Dự bị: Đã đủ ${reserveLimit} ${g} dự bị.`,
      };
    }
  }

  return {
    canSwitch: true,
    requiresSwap: false,
    swapCandidates,
    targetRole,
  };
}

/**
 * Chuẩn hóa trạng thái thi đấu từ bảng race_results.
 * Rỗng => 'FIN' (hoàn thành nếu có chiptime hợp lệ, hoặc 'PENDING' nếu chưa có chiptime).
 */
export function normalizeRaceStatus(
  rawStatus: string | null | undefined,
  chiptimeSeconds: number | null | undefined,
  category?: string
): 'FIN' | 'DNF' | 'DNS' | 'DNQ' | 'PENDING' {
  const s = (rawStatus ?? '').trim().toUpperCase();
  if (s === 'DNS') return 'DNS';
  if (s === 'DNQ' || s === 'DSQ') return 'DNQ';
  if (s === 'DNF') return 'DNF';
  if (s === 'FIN' || s === 'FINISH' || s === 'FINISHED' || s === '') {
    if (chiptimeSeconds !== null && chiptimeSeconds !== undefined && Number.isFinite(chiptimeSeconds) && chiptimeSeconds > 0) {
      const cat = (category ?? '').toLowerCase();
      const cotSeconds = cat.includes('42') ? 21600 : cat.includes('21') ? 12600 : null;
      if (cotSeconds !== null && chiptimeSeconds > cotSeconds) {
        return 'DNF';
      }
      return 'FIN';
    }
    return 'PENDING';
  }
  return 'PENDING';
}

/**
 * Tính điểm đồng đội theo quy chế (khớp 100% với hàm SQL public.calc_team_points).
 */
export function calcTeamPoints(
  category: string,
  gender: string,
  seconds: number | null | undefined
): number {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) {
    return 0;
  }

  const cat = category.toLowerCase();
  const isFemale = parseGender(gender) === 'Nữ';

  if (cat.includes('42')) {
    if (!isFemale) {
      // 42km Nam
      if (seconds < 9600) return 10;   // < 2h40'
      if (seconds < 10200) return 9;   // < 2h50'
      if (seconds < 10800) return 8;   // < 3h00'
      if (seconds < 11700) return 7;   // < 3h15'
      if (seconds < 12600) return 6;   // < 3h30'
      if (seconds < 13500) return 5;   // < 3h45'
      if (seconds < 14400) return 4;   // < 4h00'
      if (seconds < 16200) return 3;   // < 4h30'
      if (seconds < 18900) return 2;   // < 5h15'
      if (seconds <= 21600) return 1;  // <= 6h00' COT
      return 0;
    } else {
      // 42km Nữ
      if (seconds < 10800) return 10;  // < 3h00'
      if (seconds < 11700) return 9;   // < 3h15'
      if (seconds < 12600) return 8;   // < 3h30'
      if (seconds < 13800) return 7;   // < 3h50'
      if (seconds < 15000) return 6;   // < 4h10'
      if (seconds < 16200) return 5;   // < 4h30'
      if (seconds < 17400) return 4;   // < 4h50'
      if (seconds < 18900) return 3;   // < 5h15'
      if (seconds < 20400) return 2;   // < 5h40'
      if (seconds <= 21600) return 1;  // <= 6h00' COT
      return 0;
    }
  }

  if (cat.includes('21')) {
    if (!isFemale) {
      // 21km Nam
      if (seconds < 5100) return 10;   // < 1h25'
      if (seconds < 5700) return 9;    // < 1h35'
      if (seconds < 6300) return 8;    // < 1h45'
      if (seconds < 6900) return 7;    // < 1h55'
      if (seconds < 7500) return 6;    // < 2h05'
      if (seconds < 8100) return 5;    // < 2h15'
      if (seconds < 8700) return 4;    // < 2h25'
      if (seconds < 9600) return 3;    // < 2h40'
      if (seconds < 10500) return 2;   // < 2h55'
      if (seconds <= 12600) return 1;  // <= 3h30' COT
      return 0;
    } else {
      // 21km Nữ
      if (seconds < 5700) return 10;   // < 1h35'
      if (seconds < 6300) return 9;    // < 1h45'
      if (seconds < 6900) return 8;    // < 1h55'
      if (seconds < 7500) return 7;    // < 2h05'
      if (seconds < 8100) return 6;    // < 2h15'
      if (seconds < 8700) return 5;    // < 2h25'
      if (seconds < 9600) return 4;    // < 2h40'
      if (seconds < 10500) return 3;   // < 2h55'
      if (seconds < 11400) return 2;   // < 3h10'
      if (seconds <= 12600) return 1;  // <= 3h30' COT
      return 0;
    }
  }

  return 0;
}

/**
 * Định dạng tổng số giây thành H:MM:SS (hỗ trợ cộng dồn >= 24 giờ, ví dụ 194052 -> 53:54:12).
 */
export function formatSecondsToTime(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) {
    return '—';
  }
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
