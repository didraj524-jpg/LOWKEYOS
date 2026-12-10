import { useEffect, useState } from 'react';

const storageKey = (userId) => `campusos:my-courses:v1:${userId}`;

export function normalizeSubject(value) {
  return String(value || '').normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

function readMyCourses(userId) {
  if (!userId) return [];
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey(userId)) || '[]');
    return Array.isArray(stored) ? stored.filter((subject) => typeof subject === 'string' && subject.trim()) : [];
  } catch {
    return [];
  }
}

export function saveMyCourses(userId, subjects) {
  if (!userId) return;
  const unique = new Map();
  for (const subject of subjects) {
    const name = String(subject || '').trim().replace(/\s+/g, ' ');
    const key = normalizeSubject(name);
    if (key && !unique.has(key)) unique.set(key, name);
  }
  localStorage.setItem(storageKey(userId), JSON.stringify([...unique.values()].sort((a, b) => a.localeCompare(b))));
  window.dispatchEvent(new CustomEvent('campusos:my-courses-change', { detail: { userId } }));
}

export function useMyCourses(userId) {
  const [subjects, setSubjects] = useState(() => readMyCourses(userId));

  useEffect(() => {
    setSubjects(readMyCourses(userId));
    const sync = (event) => {
      if (event.type === 'campusos:my-courses-change' && event.detail?.userId && event.detail.userId !== userId) return;
      setSubjects(readMyCourses(userId));
    };
    window.addEventListener('campusos:my-courses-change', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('campusos:my-courses-change', sync);
      window.removeEventListener('storage', sync);
    };
  }, [userId]);

  return subjects;
}

export function isMyCourse(subject, selectedSubjects) {
  const key = normalizeSubject(subject);
  return Boolean(key && selectedSubjects.some((selected) => normalizeSubject(selected) === key));
}
