import { describe, expect, it } from 'vitest';
import { fold } from './fold';

describe('fold (search normalisation)', () => {
  it('makes Turkish İ ı I i all equal, and drops the cedilla / breve / diaeresis', () => {
    for (const same of ['İzmir', 'izmir', 'IZMIR', 'ızmır']) expect(fold(same)).toBe('izmir');
    expect(fold('Şişli')).toBe('sisli');
    expect(fold('Çanakkale')).toBe('canakkale');
    expect(fold('Muğla')).toBe('mugla');
    expect(fold('Ödemiş Üsküdar')).toBe('odemis uskudar');
  });

  it('ignores Arabic tashkeel and unifies the common alef / ya / ta-marbuta variants', () => {
    expect(fold('مُشْرِف')).toBe(fold('مشرف'));
    expect(fold('أحمد')).toBe(fold('احمد'));
    expect(fold('إدارة')).toBe(fold('اداره'));
    expect(fold('مستشفى')).toBe(fold('مستشفي'));
  });

  it('leaves plain ASCII alone apart from case', () => {
    expect(fold('Backend API 2')).toBe('backend api 2');
    expect(fold('')).toBe('');
  });
});
