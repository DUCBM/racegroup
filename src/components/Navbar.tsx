import React from 'react';
import { ActiveScreen, FeatureFlags, UserSession } from '../types';
import { PlusCircle, UserPlus, Trophy, BookOpen, Edit3 } from 'lucide-react';

interface NavbarProps {
  currentScreen: ActiveScreen;
  onNavigate: (screen: ActiveScreen) => void;
  currentUser: UserSession;
  featureFlags: FeatureFlags;
  onOpenUserModal: () => void;
  onOpenSupabaseModal: () => void;
  onOpenRulesModal: () => void;
  isSupabaseConfigured: boolean;
}

export const Navbar: React.FC<NavbarProps> = ({
  currentScreen,
  onNavigate,
  featureFlags,
  onOpenRulesModal,
}) => {
  return (
    <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-slate-200 shadow-xs">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-14 sm:h-16">
          {/* Navigation Links */}
          <nav className="flex items-center gap-1.5 sm:gap-2">
            <button
              onClick={() => onNavigate('directory')}
              className={`px-3.5 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition-all flex items-center gap-2 whitespace-nowrap shrink-0 ${
                currentScreen === 'directory'
                  ? 'bg-[#9f224e] text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
              }`}
            >
              <Trophy className="w-4 h-4" />
              <span>Danh sách Đội</span>
            </button>

            {featureFlags.allow_create_team && (
              <button
                onClick={() => onNavigate('create')}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition-all flex items-center gap-2 whitespace-nowrap shrink-0 ${
                  currentScreen === 'create'
                    ? 'bg-[#9f224e] text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
              >
                <PlusCircle className="w-4 h-4" />
                <span>Tạo nhóm</span>
              </button>
            )}

            {featureFlags.allow_join_team && (
              <button
                onClick={() => onNavigate('join')}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition-all flex items-center gap-2 whitespace-nowrap shrink-0 ${
                  currentScreen === 'join'
                    ? 'bg-[#9f224e] text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
              >
                <UserPlus className="w-4 h-4" />
                <span>Tham gia nhóm</span>
              </button>
            )}

            <button
              onClick={() => onNavigate('edit')}
              className={`px-3.5 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition-all flex items-center gap-2 whitespace-nowrap shrink-0 ${
                currentScreen === 'edit'
                  ? 'bg-amber-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
              }`}
            >
              <Edit3 className="w-4 h-4" />
              <span>Chỉnh sửa nhóm</span>
            </button>

            <button
              onClick={onOpenRulesModal}
              className="px-3 py-2 rounded-lg text-xs font-bold text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 uppercase tracking-wider"
              title="Xem điều lệ thi đấu"
            >
              <BookOpen className="w-4 h-4 text-[#9f224e]" />
              <span className="hidden sm:inline">Điều lệ thi đấu</span>
              <span className="sm:hidden">Điều lệ</span>
            </button>
          </nav>

          {currentScreen === 'admin' && (
            <div className="flex items-center gap-2">
              <span className="px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-rose-50 text-rose-700 border border-rose-200 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse"></span>
                Chế độ Quản trị
              </span>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
