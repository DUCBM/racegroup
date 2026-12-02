/**
 * Marathon Squad Hub - Quản lý Đăng ký Nhóm đua Marathon Đồng đội 42km & 21km
 * Athletic sports aesthetic: Orange/Red Flame & Dark Navy
 * Exact database schema mapping:
 * - Table 'teams': id, user_id, name, passcode, category, captain_name, captain_phone, captain_email, status, created_at
 * - Table 'team_members': id, user_id, team_id, bib_number, full_name, gender, distance, role, joined_at
 */

import React, { useState, useEffect } from 'react';
import { ActiveScreen, FeatureFlags, Team, TeamMember, UserSession } from './types';
import { api, DEFAULT_FEATURE_FLAGS, getCurrentUser } from './lib/database';
import { getStoredSupabaseConfig, getSupabaseClient } from './lib/supabase';
import { Navbar } from './components/Navbar';
import { RulesModal } from './components/RulesModal';
import { SupabaseConfigModal } from './components/SupabaseConfigModal';
import { UserSwitcherModal } from './components/UserSwitcherModal';
import { TeamDetailModal } from './components/TeamDetailModal';
import { TeamDirectory } from './components/screens/TeamDirectory';
import { CreateTeam } from './components/screens/CreateTeam';
import { JoinTeam } from './components/screens/JoinTeam';
import { EditTeam } from './components/screens/EditTeam';
import { AdminDashboard } from './components/screens/AdminDashboard';
import { Flame, RefreshCw, Trophy } from 'lucide-react';

function checkIsAdminRoute(): boolean {
  if (typeof window === 'undefined') return false;
  const path = (window.location.pathname || '').toLowerCase();
  const hash = (window.location.hash || '').toLowerCase();
  const search = (window.location.search || '').toLowerCase();
  return (
    path === '/admin' ||
    path === '/admin/' ||
    path.endsWith('/admin') ||
    path.endsWith('/admin/') ||
    hash === '#/admin' ||
    hash === '#admin' ||
    search.includes('admin')
  );
}

export default function App() {
  const [currentScreen, setCurrentScreen] = useState<ActiveScreen>(() => {
    return checkIsAdminRoute() ? 'admin' : 'directory';
  });
  const [teams, setTeams] = useState<Team[]>([]);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [loading, setLoading] = useState(true);

  // Active user session
  const [currentUser, setCurrentUserState] = useState<UserSession>(getCurrentUser());

  // Modals
  const [selectedTeam, setSelectedTeam] = useState<Team | null>(null);
  const [isRulesOpen, setIsRulesOpen] = useState(false);
  const [isSupabaseOpen, setIsSupabaseOpen] = useState(false);
  const [isUserModalOpen, setIsUserModalOpen] = useState(false);
  const [targetJoinTeamId, setTargetJoinTeamId] = useState<string | undefined>(undefined);
  const [targetEditTeamId, setTargetEditTeamId] = useState<string | undefined>(undefined);

  // Supabase state
  const [supabaseConfig, setSupabaseConfig] = useState(getStoredSupabaseConfig());
  const [featureFlags, setFeatureFlags] = useState<FeatureFlags>({ ...DEFAULT_FEATURE_FLAGS });

  // Load all teams, members, and feature flags
  const loadData = async () => {
    try {
      setLoading(true);
      const [fetchedTeams, allMembers, fetchedFlags] = await Promise.all([
        api.getTeams(),
        api.getAllMembers(),
        api.getFeatureFlags(),
      ]);
      setTeams(fetchedTeams);
      setMembers(allMembers);
      setFeatureFlags(fetchedFlags);

      // If a team is currently viewed, refresh its instance
      if (selectedTeam) {
        const refreshed = fetchedTeams.find((t) => t.id === selectedTeam.id);
        if (refreshed) setSelectedTeam(refreshed);
      }
    } catch (e) {
      console.warn('Error loading marathon data:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  // Đồng bộ featureFlags khi quay lại tab hoặc khi Admin thay đổi trên Supabase
  useEffect(() => {
    const refreshFlags = () => {
      api.getFeatureFlags().then(setFeatureFlags).catch(() => {});
    };

    window.addEventListener('focus', refreshFlags);

    const supabase = getSupabaseClient();
    let channel: ReturnType<NonNullable<typeof supabase>['channel']> | null = null;
    if (supabase) {
      try {
        channel = supabase
          .channel('app_settings_changes')
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'app_settings', filter: 'id=eq.default' },
            (payload) => {
              const row = payload.new as Partial<FeatureFlags> | undefined;
              if (row && typeof row === 'object') {
                setFeatureFlags({
                  allow_create_team: row.allow_create_team !== false,
                  allow_join_team: row.allow_join_team !== false,
                  allow_kick_member: row.allow_kick_member !== false,
                  allow_switch_role: row.allow_switch_role !== false,
                  updated_at: row.updated_at,
                });
              }
            }
          )
          .subscribe();
      } catch {}
    }

    return () => {
      window.removeEventListener('focus', refreshFlags);
      if (channel && supabase) {
        try {
          supabase.removeChannel(channel);
        } catch {}
      }
    };
  }, [supabaseConfig.url]);

  const handleConfigSaved = () => {
    setSupabaseConfig(getStoredSupabaseConfig());
    loadData();
  };

  // Tối ưu khi nhúng iFrame trên VnExpress:
  // 1. Tự động gửi chiều cao thực tế về trang cha qua postMessage để iframe co giãn tự nhiên theo trang (loại bỏ hoàn toàn thanh cuộn riêng)
  // 2. Tự động cuộn trang cha lên đầu khi chuyển màn hình
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });

    if (typeof window === 'undefined' || window.self === window.top) return;

    window.parent.postMessage({ type: 'VNE_MARATHON_SCROLL_TOP' }, '*');

    const reportHeight = () => {
      const root = document.getElementById('root');
      const body = document.body;
      const html = document.documentElement;

      const contentHeight = Math.max(
        root ? root.scrollHeight : 0,
        body.scrollHeight,
        body.offsetHeight,
        html.clientHeight,
        html.scrollHeight,
        html.offsetHeight
      );

      // Thêm 24px đệm an toàn để trình duyệt không kích hoạt thanh cuộn do sai số pixel
      const finalHeight = contentHeight + 24;

      window.parent.postMessage(
        {
          type: 'VNE_MARATHON_RESIZE',
          height: finalHeight,
          screen: currentScreen,
        },
        '*'
      );
    };

    // Báo ngay lập tức và sau khi animation / render hoàn tất
    reportHeight();
    const t1 = setTimeout(reportHeight, 150);
    const t2 = setTimeout(reportHeight, 400);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => reportHeight());
      observer.observe(document.body);
      const root = document.getElementById('root');
      if (root) observer.observe(root);
    }

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      if (observer) observer.disconnect();
    };
  }, [currentScreen, teams.length, members.length, selectedTeam]);

  const handleTeamCreated = (newTeam: Team) => {
    loadData();
    setSelectedTeam(newTeam);
    setCurrentScreen('directory');
  };

  const handleJoined = (team: Team) => {
    loadData();
    setSelectedTeam(team);
    setCurrentScreen('directory');
  };

  // Lắng nghe thay đổi URL (hỗ trợ truy cập /admin hoặc #/admin ẩn)
  useEffect(() => {
    const handleUrlChange = () => {
      if (checkIsAdminRoute()) {
        setCurrentScreen('admin');
      }
    };

    window.addEventListener('popstate', handleUrlChange);
    window.addEventListener('hashchange', handleUrlChange);

    return () => {
      window.removeEventListener('popstate', handleUrlChange);
      window.removeEventListener('hashchange', handleUrlChange);
    };
  }, []);

  const handleBackFromAdmin = () => {
    if (typeof window !== 'undefined') {
      try {
        window.history.pushState({}, '', window.location.pathname.replace(/\/admin\/?$/i, '') || '/');
      } catch {}
    }
    setCurrentScreen('directory');
  };

  const handleNavigateToJoinWithTeam = (teamId: string) => {
    setSelectedTeam(null);
    setTargetJoinTeamId(teamId);
    setCurrentScreen('join');
  };

  const handleNavigateToEdit = (teamId?: string) => {
    setSelectedTeam(null);
    setTargetEditTeamId(teamId);
    setCurrentScreen('edit');
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex flex-col font-sans selection:bg-[#9f224e] selection:text-white">
      {/* Top Bar Navigation */}
      <Navbar
        currentScreen={currentScreen}
        onNavigate={(screen) => {
          setSelectedTeam(null);
          setCurrentScreen(screen);
          setTargetJoinTeamId(undefined);
          setTargetEditTeamId(undefined);
        }}
        currentUser={currentUser}
        featureFlags={featureFlags}
        onOpenUserModal={() => setIsUserModalOpen(true)}
        onOpenSupabaseModal={() => setIsSupabaseOpen(true)}
        onOpenRulesModal={() => setIsRulesOpen(true)}
        isSupabaseConfigured={supabaseConfig.isConfigured}
      />

      {/* Main Content Area */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 pt-6 pb-12">
        {loading && teams.length === 0 ? (
          <div className="min-h-[50vh] flex flex-col items-center justify-center gap-3 text-slate-500">
            <RefreshCw className="w-8 h-8 text-[#9f224e] animate-spin" />
            <p className="text-xs uppercase tracking-wider font-semibold">
              Đang tải danh sách đội đua...
            </p>
          </div>
        ) : (
          <>
            {/* Screen 1: Team Directory & Overview */}
            {currentScreen === 'directory' && (
              <TeamDirectory
                teams={teams}
                members={members}
                featureFlags={featureFlags}
                onSelectTeam={(team) => setSelectedTeam(team)}
                onNavigate={(screen) => setCurrentScreen(screen)}
                onEditTeam={(team) => handleNavigateToEdit(team.id)}
              />
            )}

            {/* Screen 2: Create Team */}
            {currentScreen === 'create' && (
              <CreateTeam
                currentUser={currentUser}
                teams={teams}
                members={members}
                isCreateEnabled={featureFlags.allow_create_team}
                onTeamCreated={handleTeamCreated}
                onCancel={() => setCurrentScreen('directory')}
              />
            )}

            {/* Screen 3: Join Team */}
            {currentScreen === 'join' && (
              <JoinTeam
                teams={teams}
                members={members}
                currentUser={currentUser}
                isJoinEnabled={featureFlags.allow_join_team}
                initialTeamId={targetJoinTeamId}
                onJoined={handleJoined}
                onRefreshData={loadData}
                onCancel={() => {
                  setCurrentScreen('directory');
                  setTargetJoinTeamId(undefined);
                }}
              />
            )}

            {/* Screen 4: Edit Team */}
            {currentScreen === 'edit' && (
              <EditTeam
                teams={teams}
                members={members}
                currentUser={currentUser}
                featureFlags={featureFlags}
                initialTeamId={targetEditTeamId}
                onCancel={() => {
                  setCurrentScreen('directory');
                  setTargetEditTeamId(undefined);
                }}
                onRefreshData={loadData}
                onNavigateToJoin={handleNavigateToJoinWithTeam}
              />
            )}

            {/* Screen 5: Admin Dashboard (Hidden URL: /admin) */}
            {currentScreen === 'admin' && (
              <AdminDashboard
                teams={teams}
                members={members}
                featureFlags={featureFlags}
                onFeatureFlagsUpdated={setFeatureFlags}
                onBackToHome={handleBackFromAdmin}
                onRefreshData={loadData}
              />
            )}
          </>
        )}
      </main>

      {/* Team Detail Modal (Available from any screen or directory card) */}
      {selectedTeam && (
        <TeamDetailModal
          team={selectedTeam}
          members={members.filter((m) => m.team_id === selectedTeam.id)}
          currentUser={currentUser}
          featureFlags={featureFlags}
          onClose={() => setSelectedTeam(null)}
          onRefresh={loadData}
          onNavigateToJoin={handleNavigateToJoinWithTeam}
          onNavigateToEdit={handleNavigateToEdit}
        />
      )}

      {/* Modals */}
      <RulesModal isOpen={isRulesOpen} onClose={() => setIsRulesOpen(false)} />

      <SupabaseConfigModal
        isOpen={isSupabaseOpen}
        onClose={() => setIsSupabaseOpen(false)}
        onConfigSaved={handleConfigSaved}
      />

      <UserSwitcherModal
        isOpen={isUserModalOpen}
        onClose={() => setIsUserModalOpen(false)}
        currentUser={currentUser}
        onUserChanged={(user) => {
          setCurrentUserState(user);
          loadData();
        }}
      />
    </div>
  );
}
