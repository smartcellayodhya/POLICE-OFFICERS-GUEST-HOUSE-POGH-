import { NextRequest, NextResponse } from 'next/server';
import {
  verifyServerCredentials,
  createSessionToken,
  setAuthCookie,
  checkRateLimit,
  getClientIp,
} from '@/lib/serverAuth';

export async function POST(req: NextRequest) {
  try {
    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { success: false, error: 'Invalid JSON request body' },
        { status: 400 }
      );
    }

    const { username, password } = body || {};

    if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password.trim()) {
      return NextResponse.json(
        { success: false, error: 'Username and password are required' },
        { status: 400 }
      );
    }

    const ip = getClientIp(req);
    const rateCheck = checkRateLimit(`login:${ip}:${username.trim().toLowerCase()}`, 10, 5 * 60 * 1000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: `अत्यधिक लॉगिन प्रयास। कृपया ${rateCheck.retryAfterSec} सेकंड बाद पुनः प्रयास करें।`,
        },
        { status: 429 }
      );
    }

    const { user, authUnavailable } = await verifyServerCredentials(username, password);
    if (authUnavailable) {
      return NextResponse.json(
        { success: false, error: 'डेटाबेस प्रमाणीकरण सेवा अभी अस्थायी रूप से अनुपलब्ध है। कृपया पुनः प्रयास करें।' },
        { status: 503 }
      );
    }

    if (!user) {
      return NextResponse.json(
        { success: false, error: 'अमान्य क्रेडेंशियल (Invalid username or password)' },
        { status: 401 }
      );
    }

    const token = await createSessionToken(user);
    const response = NextResponse.json({
      success: true,
      user,
      token,
    });

    return setAuthCookie(response, token);
  } catch (err: any) {
    console.error('Login route error:', err);
    return NextResponse.json(
      { success: false, error: 'Internal server error during login' },
      { status: 500 }
    );
  }
}
