'use client';

import React from 'react';
import {
  LayoutDashboard,
  BellRing,
  BedDouble,
  BookOpenCheck,
  BarChart3,
} from 'lucide-react';
import { NavTab } from './Sidebar';
import { useLanguage } from '@/lib/languageContext';

interface MobileBottomNavProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  pendingRequestsCount?: number;
}

const MobileBottomNavComponent: React.FC<MobileBottomNavProps> = ({
  activeTab,
  onSelectTab,
  pendingRequestsCount = 0,
}) => {
  const { language } = useLanguage();

  const items: Array<{
    id: NavTab;
    labelHi: string;
    labelEn: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    {
      id: 'dashboard',
      labelHi: 'डैशबोर्ड',
      labelEn: 'Home',
      icon: LayoutDashboard,
    },
    {
      id: 'requests',
      labelHi: 'अनुरोध',
      labelEn: 'Requests',
      icon: BellRing,
      badge: pendingRequestsCount,
    },
    {
      id: 'matrix',
      labelHi: 'कमरे',
      labelEn: 'Suites',
      icon: BedDouble,
    },
    {
      id: 'bookings',
      labelHi: 'पंजिका',
      labelEn: 'Register',
      icon: BookOpenCheck,
    },
    {
      id: 'monthly',
      labelHi: 'लेखा',
      labelEn: 'Accounts',
      icon: BarChart3,
    },
  ];

  return (
    <nav
      aria-label="Mobile Navigation"
      className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe shadow-[0_-4px_20px_-4px_rgba(15,23,42,0.08)] select-none no-print"
    >
      <div className="grid grid-cols-5 items-stretch max-w-xl mx-auto">
        {items.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`relative flex flex-col items-center justify-center py-2 px-1 transition active:scale-95 cursor-pointer ${
                isActive ? 'text-slate-950 font-bold' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              {isActive && (
                <span className="absolute top-0 inset-x-3 h-0.5 rounded-b-full bg-amber-500" />
              )}
              <div
                className={`relative p-1.5 rounded-xl transition ${
                  isActive ? 'bg-amber-100/90 text-amber-800' : ''
                }`}
              >
                <Icon className="w-4 h-4 sm:w-5 sm:h-5" />
                {item.badge && item.badge > 0 ? (
                  <span className="absolute -top-1 -right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-600 text-white text-[9px] font-black flex items-center justify-center shadow-xs animate-pulse">
                    {item.badge > 99 ? '99+' : item.badge}
                  </span>
                ) : null}
              </div>
              <span className="text-[10px] leading-tight mt-0.5 truncate max-w-full">
                {language === 'hi' ? item.labelHi : item.labelEn}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};

export const MobileBottomNav = React.memo(MobileBottomNavComponent);
