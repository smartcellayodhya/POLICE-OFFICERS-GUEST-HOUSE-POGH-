import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser, verifyServerCredentials, updateServerPassword } from '@/lib/serverAuth';

export async function POST(req: NextRequest) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized. Please login again.' },
        { status: 401 }
      );
    }

    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { success: false, error: 'Invalid JSON request body' },
        { status: 400 }
      );
    }

    const { currentPassword, newPassword, targetUsername } = body || {};

    const cleanTarget = (typeof targetUsername === 'string' && targetUsername ? targetUsername : user.username)
      .trim()
      .toLowerCase();
    const isAdminResettingOther = user.role === 'admin' && cleanTarget !== user.username.toLowerCase();

    if (typeof newPassword !== 'string' || newPassword.trim().length < 6) {
      return NextResponse.json(
        { success: false, error: 'नया पासवर्ड न्यूनतम 6 अक्षरों का होना चाहिए (Minimum 6 characters)' },
        { status: 400 }
      );
    }
    const cleanNewPassword = newPassword.trim();

    if (isAdminResettingOther) {
      // Admin is authorized to reset other staff accounts
      const allowedUsers = ['operator', 'officer', 'admin'];
      if (!allowedUsers.includes(cleanTarget)) {
        return NextResponse.json(
          { success: false, error: 'अमान्य खाता (Invalid target username)' },
          { status: 400 }
        );
      }

      const updateRes = await updateServerPassword(cleanTarget, cleanNewPassword);
      if (!updateRes.success) {
        return NextResponse.json(
          { success: false, error: `डेटाबेस में पासवर्ड अपडेट विफल रहा: ${updateRes.error}` },
          { status: 500 }
        );
      }
      return NextResponse.json({
        success: true,
        message: `Password for ${cleanTarget} updated successfully on server`,
      });
    }

    // Normal user or admin updating their own password: verify existing password
    if (typeof currentPassword !== 'string' || !currentPassword.trim()) {
      return NextResponse.json(
        { success: false, error: 'वर्तमान पासवर्ड आवश्यक है (Current password is required)' },
        { status: 400 }
      );
    }

    const verifiedRes = await verifyServerCredentials(user.username, currentPassword.trim());
    if (verifiedRes.authUnavailable) {
      return NextResponse.json(
        { success: false, error: 'डेटाबेस प्रमाणीकरण सेवा अभी अनुपलब्ध है।' },
        { status: 503 }
      );
    }
    if (!verifiedRes.user) {
      return NextResponse.json(
        { success: false, error: 'वर्तमान पासवर्ड गलत है (Incorrect current password)' },
        { status: 400 }
      );
    }

    const updateRes = await updateServerPassword(user.username, cleanNewPassword);
    if (!updateRes.success) {
      return NextResponse.json(
        { success: false, error: `डेटाबेस में पासवर्ड अपडेट विफल रहा: ${updateRes.error}` },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      message: 'Password updated successfully on server',
    });
  } catch (err: any) {
    console.error('Change password error:', err);
    return NextResponse.json(
      { success: false, error: 'Internal server error while changing password' },
      { status: 500 }
    );
  }
}
