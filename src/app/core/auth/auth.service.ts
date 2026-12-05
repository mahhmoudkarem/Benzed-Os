import { Injectable, inject, signal } from '@angular/core';
import type { User } from '@supabase/supabase-js';
import { SupabaseService } from '../supabase/supabase.service';
import { SUPABASE_CONFIG } from '../config/supabase.config';

/** تسجيل الدخول بيوزر وباسورد (يوزر واحد بيتعمل من Supabase Dashboard) */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly sb = inject(SupabaseService).client;
  readonly user = signal<User | null>(null);
  private listening = false;

  /** بيقرا الـ session المحفوظة على الجهاز (بيشتغل أوفلاين كمان) */
  async init(): Promise<void> {
    let user: User | null = null;
    try {
      const { data } = await this.sb.auth.getSession();
      user = data.session?.user ?? null;
    } catch {
      /* أوفلاين */
    }
    // لو الـ token انتهى والنت فاصل، getSession ممكن ترجع فاضي رغم إن الـ session محفوظة.
    // في الحالة دي نكمّل أوفلاين باليوزر المحفوظ، و Supabase هيجدد الـ token أول ما النت يرجع.
    if (!user && !navigator.onLine) user = storedUser();
    this.user.set(user);
    if (!this.listening) {
      this.listening = true;
      this.sb.auth.onAuthStateChange((_event, session) => this.user.set(session?.user ?? null));
    }
  }

  async signIn(username: string, password: string): Promise<User> {
    const { data, error } = await this.sb.auth.signInWithPassword({ email: toEmail(username), password });
    if (error || !data.user) throw error || new Error('Login failed');
    this.user.set(data.user);
    return data.user;
  }

  async signOut(): Promise<void> {
    // scope local: يطلع من الجهاز ده بس من غير ما يحتاج نت
    await this.sb.auth.signOut({ scope: 'local' });
    this.user.set(null);
  }
}

function storedUser(): User | null {
  try {
    const raw = localStorage.getItem('benzed-auth');
    return raw ? (JSON.parse(raw)?.user ?? null) : null;
  } catch {
    return null;
  }
}

export function toEmail(username: string): string {
  const u = username.trim().toLowerCase();
  return u.includes('@') ? u : u + '@' + SUPABASE_CONFIG.usernameDomain;
}
