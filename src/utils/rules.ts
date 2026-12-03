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
