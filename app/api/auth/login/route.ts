import { NextRequest, NextResponse } from 'next/server';
import { verifyServerCredentials, createSessionToken, setAuthCookie } from '@/lib/serverAuth';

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

    const user = await verifyServerCredentials(username, password);
    if (!user) {
      return NextResponse.json(
        { success: false, error: 'अमान्य क्रेडेंशियल (Invalid username or password)' },
        { status: 401 }
      );
    }

    const token = createSessionToken(user);
    const response = NextResponse.json({
      success: true,
      user,
      token, // Also returned for client-side API/offline fallback storage
    });

    // Set secure httpOnly cookie
    return setAuthCookie(response, token);
  } catch (err: any) {
    console.error('Login route error:', err);
    return NextResponse.json(
      { success: false, error: 'Internal server error during login' },
      { status: 500 }
    );
  }
}
