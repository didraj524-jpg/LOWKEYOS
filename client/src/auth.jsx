import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { api, getToken, setToken, setUnauthorizedHandler } from './api.js';
import { clearOfflineData, getOfflineUser, saveOfflineUser } from './offline.js';

const AuthContext = createContext(null);
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [offlineMode, setOfflineMode] = useState(() => !navigator.onLine);
  const [loading, setLoading] = useState(Boolean(getToken())); // true while restoring a saved session

  const logout = useCallback(() => {
    setToken(null);
    setUser(null);
    setOfflineMode(!navigator.onLine);
    clearOfflineData();
  }, []);

  useEffect(() => {
    const handleOnline = () => setOfflineMode(false);
    const handleOffline = () => setOfflineMode(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(logout);
    if (!getToken()) return;
    api.get('/auth/me')
      .then((data) => {
        setUser(data.user);
        saveOfflineUser(data.user);
        setOfflineMode(false);
      })
      .catch(() => {
        const cachedUser = getOfflineUser();
        if (getToken() && cachedUser) {
          setUser(cachedUser);
          setOfflineMode(true);
          return;
        }
        logout();
      })
      .finally(() => setLoading(false));
  }, [logout]);

  const finishAuth = (data) => {
    setToken(data.token);
    setUser(data.user);
    saveOfflineUser(data.user);
    setOfflineMode(false);
  };

  const login = async (email, password) => finishAuth(await api.post('/auth/login', { email, password }));
  const register = async (name, email, password) => finishAuth(await api.post('/auth/register', { name, email, password }));

  return (
    <AuthContext.Provider value={{ user, loading, offlineMode, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
}
