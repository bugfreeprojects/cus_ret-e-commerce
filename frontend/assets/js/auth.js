import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

const STORAGE_KEY = "dual-portal-supabase-session";

let supabaseClient = null;

function getSessionStorage() {
  return {
    getItem(key) {
      return window.sessionStorage.getItem(key);
    },
    setItem(key, value) {
      window.sessionStorage.setItem(key, value);
    },
    removeItem(key) {
      window.sessionStorage.removeItem(key);
    },
  };
}

export function initializeAuthClient(config) {
  if (!config?.supabaseEnabled || !config.supabaseUrl || !config.supabaseAnonKey) {
    supabaseClient = null;
    return null;
  }

  supabaseClient = createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storageKey: STORAGE_KEY,
      storage: getSessionStorage(),
    },
  });

  return supabaseClient;
}

function requireClient() {
  if (!supabaseClient) {
    throw new Error("Supabase authentication is not configured.");
  }

  return supabaseClient;
}

export async function registerWithPassword({ email, password, fullName, role }) {
  const client = requireClient();
  return client.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: window.location.origin,
      data: {
        full_name: fullName,
        role,
      },
    },
  });
}

export async function loginWithPassword({ email, password }) {
  const client = requireClient();
  return client.auth.signInWithPassword({
    email,
    password,
  });
}

export async function logoutCurrentUser() {
  const client = requireClient();
  return client.auth.signOut();
}

export async function getCurrentSession() {
  const client = requireClient();
  return client.auth.getSession();
}

export function onAuthStateChange(callback) {
  const client = requireClient();
  return client.auth.onAuthStateChange(callback);
}
