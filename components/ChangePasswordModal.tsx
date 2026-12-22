'use client';

import React, { useState, useEffect, useRef } from 'react';
import { changeUserPassword, adminResetUserPassword, syncLocalCustomCredential, AuthUser } from '@/lib/auth';
import { logActivity } from '@/lib/auditLog';
import { X, Lock, KeyRound, CheckCircle2, AlertCircle, Eye, EyeOff, User } from 'lucide-react';
import { useLanguage } from '@/lib/languageContext';

interface ChangePasswordModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser?: AuthUser | null;
}

export const ChangePasswordModal: React.FC<ChangePasswordModalProps> = ({
  isOpen,
  onClose,
  currentUser,
}) => {
  const { language } = useLanguage();
  const isAdmin = currentUser?.role === 'admin';
  
  const [targetUser, setTargetUser] = useState<'admin' | 'officer' | 'operator'>('admin');
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showOldPassword, setShowOldPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (isOpen) {
      if (currentUser?.username === 'operator') {
        setTargetUser('operator');
      } else if (currentUser?.username === 'officer') {
        setTargetUser('officer');
      } else {
        setTargetUser('admin');
      }
      setOldPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setErrorMsg('');
      setSuccessMsg('');
    }
  }, [isOpen, currentUser]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, submitting, onClose]);

  if (!isOpen) return null;

  // Admin resetting another account directly without needing old password
  const isAdminResettingOther = isAdmin && targetUser !== 'admin';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');

    const trimmedNew = newPassword.trim();
    const trimmedConfirm = confirmPassword.trim();

    if (trimmedNew !== trimmedConfirm) {
      setErrorMsg(language === 'hi' ? 'नया पासवर्ड और पुष्टि पासवर्ड मेल नहीं खाते।' : 'New passwords do not match.');
      return;
    }

    if (trimmedNew.length < 6) {
      setErrorMsg(language === 'hi' ? 'नया पासवर्ड कम से कम 6 अक्षरों का होना चाहिए।' : 'New password must be at least 6 characters.');
      return;
    }

    setSubmitting(true);

    (async () => {
      try {
        const token = localStorage.getItem('pogh_auth_token');
        const sRes = await fetch('/api/auth/change-password', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            targetUsername: targetUser,
            currentPassword: isAdminResettingOther ? undefined : oldPassword.trim(),
            newPassword: trimmedNew,
          }),
        });
        const sData = await sRes.json();
        if (sRes.ok && sData.success) {
          syncLocalCustomCredential(targetUser, trimmedNew);
          setSubmitting(false);
          setSuccessMsg(language === 'hi' ? 'पासवर्ड सफलतापूर्वक बदल दिया गया है!' : 'Password updated successfully!');
          const targetLabel =
            targetUser === 'admin'
              ? 'SSP Office'
              : targetUser === 'operator'
              ? 'Guest House Operator'
              : 'Duty Officer';
          logActivity(
            'UPDATE',
            `पासवर्ड बदला गया (${targetUser})`,
            `उपयोगकर्ता: ${targetLabel}`,
            currentUser?.displayName || 'System'
          );
          closeTimerRef.current = setTimeout(() => {
            onClose();
          }, 1200);
          return;
        } else {
          setSubmitting(false);
          setErrorMsg(sData?.error || (language === 'hi' ? 'सर्वर पर पासवर्ड अपडेट विफल रहा।' : 'Failed to update password on server.'));
          return;
        }
      } catch (err) {
        console.warn('Server password change error:', err);
        // Only fall back locally when offline / unreachable, with explicit notice
        const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
        if (!isOffline) {
          setSubmitting(false);
          setErrorMsg(
            language === 'hi'
              ? 'सर्वर से संपर्क नहीं हो सका। ऑनलाइन लॉगिन पासवर्ड बदलने हेतु इंटरनेट जांचकर पुनः प्रयास करें।'
              : 'Could not reach server. Please check connection and retry.'
          );
          return;
        }

        const res = isAdminResettingOther
          ? adminResetUserPassword(targetUser, trimmedNew)
          : changeUserPassword(targetUser, oldPassword.trim(), trimmedNew);
        setSubmitting(false);
        if (!res.success) {
          setErrorMsg(res.message);
        } else {
          setSuccessMsg(
            language === 'hi'
              ? 'पासवर्ड ऑफ़लाइन लोकल ब्राउज़र में अपडेट किया गया।'
              : 'Password updated in offline local mode.'
          );
          closeTimerRef.current = setTimeout(() => {
            onClose();
          }, 1200);
        }
      }
    })();
  };

  return (
    <div 
      onClick={() => !submitting && onClose()}
      className="fixed inset-0 z-50 overflow-y-auto flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/70 backdrop-blur-xs font-sans"
    >
      <div 
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl max-w-md w-full border border-slate-200 overflow-hidden sm:my-6 max-h-[90dvh] flex flex-col animate-in fade-in zoom-in-95 duration-150"
      >
        {/* Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between border-b border-amber-500">
          <div className="flex items-center gap-2">
            <div className="p-1.5 rounded-lg bg-amber-400 text-slate-950">
              <KeyRound className="w-4 h-4" />
            </div>
            <h3 className="text-sm sm:text-base font-bold">
              {language === 'hi' ? 'लॉगिन पासवर्ड बदलें' : 'Change Password'}
            </h3>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={() => !submitting && onClose()}
            aria-label={language === 'hi' ? 'बंद करें' : 'Close'}
            className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-5 sm:p-6 space-y-4 overflow-y-auto flex-1">
          
          {/* Account Selector (Strictly Admin Only) */}
          {isAdmin && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5 flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 text-slate-500" />
                <span>{language === 'hi' ? 'उपयोगकर्ता खाता चुनें' : 'Select Account'}</span>
              </label>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setTargetUser('admin');
                    setOldPassword('');
                    setNewPassword('');
                    setConfirmPassword('');
                    setErrorMsg('');
                    setSuccessMsg('');
                  }}
                  className={`py-2 px-2 rounded-xl text-xs font-bold transition border text-center ${
                    targetUser === 'admin'
                      ? 'bg-amber-50 border-amber-400 text-amber-950 shadow-xs'
                      : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {language === 'hi' ? 'एडमिन' : 'Admin'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTargetUser('operator');
                    setOldPassword('');
                    setNewPassword('');
                    setConfirmPassword('');
                    setErrorMsg('');
                    setSuccessMsg('');
                  }}
                  className={`py-2 px-2 rounded-xl text-xs font-bold transition border text-center ${
                    targetUser === 'operator'
                      ? 'bg-emerald-50 border-emerald-400 text-emerald-950 shadow-xs'
                      : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {language === 'hi' ? 'ऑपरेटर' : 'Operator'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTargetUser('officer');
                    setOldPassword('');
                    setNewPassword('');
                    setConfirmPassword('');
                    setErrorMsg('');
                    setSuccessMsg('');
                  }}
                  className={`py-2 px-2 rounded-xl text-xs font-bold transition border text-center ${
                    targetUser === 'officer'
                      ? 'bg-blue-50 border-blue-400 text-blue-950 shadow-xs'
                      : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {language === 'hi' ? 'अधिकारी' : 'Officer'}
                </button>
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2 animate-in fade-in duration-150">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs flex items-center gap-2 animate-in fade-in duration-150">
              <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* Current / Old Password (Not required if Admin is resetting other user) */}
          {!isAdminResettingOther ? (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center justify-between">
                <span>{language === 'hi' ? 'वर्तमान पासवर्ड *' : 'Current Password *'}</span>
              </label>
              <div className="relative">
                <input
                  type={showOldPassword ? 'text' : 'password'}
                  required
                  value={oldPassword}
                  onChange={(e) => setOldPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-3.5 pr-10 py-2 text-base sm:text-sm rounded-xl border border-slate-300 focus:border-amber-500 focus:ring-1 focus:ring-amber-500 outline-none transition"
                />
                <button
                  type="button"
                  aria-label={showOldPassword ? 'Hide password' : 'Show password'}
                  onClick={() => setShowOldPassword(!showOldPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition"
                >
                  {showOldPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          ) : (
            <div className="p-3 bg-amber-50/80 border border-amber-200/80 rounded-xl text-xs text-amber-900 font-medium">
              {language === 'hi'
                ? `एडमिन विशेषाधिकार: आप ${targetUser === 'operator' ? 'काउंटर ऑपरेटर' : 'ड्यूटी अधिकारी'} का पासवर्ड सीधे रीसेट कर सकते हैं (पुराना पासवर्ड आवश्यक नहीं है)।`
                : `Admin privilege: Resetting ${targetUser === 'operator' ? 'Operator' : 'Duty Officer'} password directly (old password not required).`}
            </div>
          )}

          {/* New Password */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {language === 'hi' ? 'नया पासवर्ड *' : 'New Password *'}
            </label>
            <div className="relative">
              <input
                type={showNewPassword ? 'text' : 'password'}
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full pl-3.5 pr-10 py-2 text-base sm:text-sm rounded-xl border border-slate-300 focus:border-amber-500 focus:ring-1 focus:ring-amber-500 outline-none transition"
              />
              <button
                type="button"
                aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowNewPassword(!showNewPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* Confirm New Password */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {language === 'hi' ? 'नए पासवर्ड की पुष्टि करें *' : 'Confirm New Password *'}
            </label>
            <div className="relative">
              <input
                type={showConfirmPassword ? 'text' : 'password'}
                required
                minLength={6}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full pl-3.5 pr-10 py-2 text-base sm:text-sm rounded-xl border border-slate-300 focus:border-amber-500 focus:ring-1 focus:ring-amber-500 outline-none transition"
              />
              <button
                type="button"
                aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition"
              >
                {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2.5 pb-safe">
            <button
              type="button"
              disabled={submitting}
              onClick={() => !submitting && onClose()}
              className="px-4 py-2 text-xs font-semibold rounded-xl text-slate-600 hover:bg-slate-100 transition disabled:opacity-50"
            >
              {language === 'hi' ? 'रद्द करें' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 text-xs font-bold rounded-xl text-slate-950 bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 shadow-sm transition active:scale-95 disabled:opacity-50"
            >
              {submitting
                ? (language === 'hi' ? 'सहेज रहे हैं...' : 'Updating...')
                : (language === 'hi' ? 'पासवर्ड सहेजें' : 'Update Password')}
            </button>
          </div>
        </form>

      </div>
    </div>
  );
};
