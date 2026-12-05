import { Injectable, inject } from '@angular/core';
import { SettingsService } from './settings.service';
import { APP_CONFIG } from '../config/app-config';

/** بيانات الشركة اللي بتظهر في الفاتورة (متخزنة في settings فبتتزامن على أجهزتك) */
export interface CompanyProfile {
  name: string;
  phone: string;
  address: string;
  /** dataURL للوجو، أو فاضي = لوجو BENZED الافتراضي */
  logo: string;
  /** سطر في آخر الفاتورة (طرق الدفع / شكر) */
  footer: string;
}

export const DEFAULT_LOGO = '/brand/benzed-icon-teal.png';
const KEY = 'company.profile';

@Injectable({ providedIn: 'root' })
export class CompanyProfileService {
  private readonly settings = inject(SettingsService);

  async get(): Promise<CompanyProfile> {
    const p = await this.settings.get<Partial<CompanyProfile>>(KEY, {});
    return {
      name: p.name || this.settings.setup().companyName || APP_CONFIG.company,
      phone: p.phone || '',
      address: p.address || '',
      logo: p.logo || '',
      footer: p.footer || '',
    };
  }

  async save(p: CompanyProfile): Promise<void> {
    await this.settings.set(KEY, p);
  }

  /** بيصغّر اللوجو لـ 320px عشان يفضل صغير في الداتابيز والمزامنة */
  async logoFromFile(file: File): Promise<string> {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 320 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  }
}
