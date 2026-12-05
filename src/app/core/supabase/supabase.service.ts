import { Injectable } from '@angular/core';
import { SupabaseClient, createClient } from '@supabase/supabase-js';
import { SUPABASE_CONFIG } from '../config/supabase.config';

/** نسخة واحدة من Supabase client للتطبيق كله */
@Injectable({ providedIn: 'root' })
export class SupabaseService {
  readonly client: SupabaseClient = createClient(SUPABASE_CONFIG.url, SUPABASE_CONFIG.anonKey, {
    auth: {
      persistSession: true, // الـ session بتفضل محفوظة، مش هيكتب الباسورد كل مرة
      autoRefreshToken: true,
      detectSessionInUrl: false,
      storageKey: 'benzed-auth',
    },
  });
}
