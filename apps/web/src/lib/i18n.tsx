'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

export type SupportedLocale = 'en' | 'mr' | 'hi';

const DICTIONARY: Record<SupportedLocale, Record<string, string>> = {
  en: {
    'nav.shop': 'Shop',
    'nav.offers': 'Offers',
    'nav.business': 'Business Orders',
    'nav.story': 'Our Story',
    'nav.support': 'Support',
    'nav.search': 'Search',
    'nav.wishlist': 'Wishlist',
    'nav.account': 'Account',
    'nav.cart': 'Cart',
    'footer.shop': 'Shop & Discover',
    'footer.care': 'Customer Care',
    'footer.company': 'Company & Policies',
    'footer.allProducts': 'All Products',
    'footer.search': 'Search Catalogue',
    'footer.offers': 'Active Offers',
    'footer.b2b': 'Business (B2B) Ordering',
    'footer.account': 'My Account',
    'footer.orders': 'Track Orders',
    'footer.wishlist': 'Wishlist',
    'footer.support': 'Contact & Support',
    'footer.story': 'Our Story & Quality',
    'footer.shipping': 'Shipping & Delivery Policy',
    'footer.returns': 'Refund & Cancellation Policy',
    'footer.admin': 'Staff Console',
    'ai.title': 'Shopping Assistant',
    'ai.disabled': 'The AI shopping assistant is currently disabled. Browse our catalogue or contact support.',
    'ai.placeholder': 'Ask about products, sizes, prices, or your order...',
    'ai.send': 'Send',
  },
  mr: {
    'nav.shop': 'खरेदी',
    'nav.offers': 'ऑफर्स',
    'nav.business': 'व्यवसाय ऑर्डर',
    'nav.story': 'आमची कहाणी',
    'nav.support': 'मदत',
    'nav.search': 'शोधा',
    'nav.wishlist': 'आवडती यादी',
    'nav.account': 'खाते',
    'nav.cart': 'कार्ट',
    'footer.shop': 'खरेदी आणि उत्पादने',
    'footer.care': 'ग्राहक सेवा',
    'footer.company': 'कंपनी आणि धोरणे',
    'footer.allProducts': 'सर्व उत्पादने',
    'footer.search': 'उत्पादने शोधा',
    'footer.offers': 'चालू ऑफर्स',
    'footer.b2b': 'व्यवसाय (B2B) ऑर्डरिंग',
    'footer.account': 'माझे खाते',
    'footer.orders': 'ऑर्डर ट्रॅक करा',
    'footer.wishlist': 'आवडती यादी',
    'footer.support': 'संपर्क आणि मदत',
    'footer.story': 'आमची कहाणी आणि गुणवत्ता',
    'footer.shipping': 'शिपिंग आणि डिलिव्हरी धोरण',
    'footer.returns': 'परतावा आणि रद्दीकरण धोरण',
    'footer.admin': 'स्टाफ कन्सोल',
    'ai.title': 'खरेदी सहाय्यक',
    'ai.disabled': 'AI खरेदी सहाय्यक सध्या बंद आहे. कृपया आमची उत्पादने पहा किंवा मदतीशी संपर्क साधा.',
    'ai.placeholder': 'उत्पादने, पॅक आकार, किंमती किंवा ऑर्डरबद्दल विचारा...',
    'ai.send': 'पाठवा',
  },
  hi: {
    'nav.shop': 'खरीदारी',
    'nav.offers': 'ऑफ़र',
    'nav.business': 'व्यवसाय ऑर्डर',
    'nav.story': 'हमारी कहानी',
    'nav.support': 'सहायता',
    'nav.search': 'खोजें',
    'nav.wishlist': 'पसंदीदा सूची',
    'nav.account': 'खाता',
    'nav.cart': 'कार्ट',
    'footer.shop': 'खरीदारी और उत्पाद',
    'footer.care': 'ग्राहक सहायता',
    'footer.company': 'कंपनी और नीतियाँ',
    'footer.allProducts': 'सभी उत्पाद',
    'footer.search': 'उत्पाद खोजें',
    'footer.offers': 'सक्रिय ऑफ़र',
    'footer.b2b': 'व्यवसाय (B2B) ऑर्डरिंग',
    'footer.account': 'मेरा खाता',
    'footer.orders': 'ऑर्डर ट्रैक करें',
    'footer.wishlist': 'पसंदीदा सूची',
    'footer.support': 'संपर्क और सहायता',
    'footer.story': 'हमारी कहानी और गुणवत्ता',
    'footer.shipping': 'शिपिंग और डिलीवरी नीति',
    'footer.returns': 'रिफंड और रद्दीकरण नीति',
    'footer.admin': 'स्टाफ कंसोल',
    'ai.title': 'शॉपिंग असिस्टेंट',
    'ai.disabled': 'AI शॉपिंग असिस्टेंट अभी बंद है। कृपया उत्पाद सूची देखें या सहायता से संपर्क करें।',
    'ai.placeholder': 'उत्पादों, पैक साइज़, कीमतों या अपने ऑर्डर के बारे में पूछें...',
    'ai.send': 'भेजें',
  },
};

interface LocaleContextValue {
  locale: SupportedLocale;
  setLocale: (locale: SupportedLocale) => void;
  t: (key: string) => string;
  formatInr: (paise: number) => string;
}

const LocaleContext = createContext<LocaleContextValue | null>(null);

const LOCALE_STORAGE_KEY = 'kisan_preferred_locale';

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<SupportedLocale>('en');

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const saved = window.localStorage.getItem(LOCALE_STORAGE_KEY);
      if (saved === 'en' || saved === 'mr' || saved === 'hi') {
        setLocaleState(saved);
        document.documentElement.lang = saved;
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  function setLocale(next: SupportedLocale) {
    setLocaleState(next);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
      document.documentElement.lang = next;
    }
  }

  function t(key: string): string {
    return DICTIONARY[locale]?.[key] ?? DICTIONARY.en[key] ?? key;
  }

  function formatInr(paise: number): string {
    const intlLocale = locale === 'mr' ? 'mr-IN' : locale === 'hi' ? 'hi-IN' : 'en-IN';
    return new Intl.NumberFormat(intlLocale, {
      style: 'currency',
      currency: 'INR',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(paise / 100);
  }

  return (
    <LocaleContext.Provider value={{ locale, setLocale, t, formatInr }}>
      {children}
    </LocaleContext.Provider>
  );
}

export function useLocale() {
  const ctx = useContext(LocaleContext);
  if (!ctx) {
    return {
      locale: 'en' as SupportedLocale,
      setLocale: () => undefined,
      t: (key: string) => DICTIONARY.en[key] ?? key,
      formatInr: (paise: number) => `₹${(paise / 100).toFixed(2)}`,
    };
  }
  return ctx;
}
