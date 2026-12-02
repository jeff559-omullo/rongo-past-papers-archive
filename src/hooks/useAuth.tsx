import { useState, useEffect, createContext, useContext } from 'react';
import { User, Session } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';

interface AuthContextType {
  user: User | null;
  session: Session | null;
  loading: boolean;
  hasAccess: boolean;
  isAdmin: boolean;
  checkAccess: () => Promise<void>;
  checkAdminStatus: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [hasAccess, setHasAccess] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);

  const checkAccess = async () => {
    if (!user) {
      setHasAccess(false);
      return;
    }

    try {
      const { data, error } = await supabase
        .from('user_payments')
        .select('id')
        .eq('user_id', user.id)
        .eq('status', 'completed')
        .gt('expires_at', new Date().toISOString())
        .limit(1)
        .maybeSingle();

      if (error) {
        console.error('Error checking access:', error);
        setHasAccess(false);
      } else {
        setHasAccess(Boolean(data));
      }
    } catch (error) {
      console.error('Error checking access:', error);
      setHasAccess(false);
    }
  };

  const checkAdminStatus = async () => {
    if (!user) {
      setIsAdmin(false);
      return;
    }

    try {
      if (user.email?.toLowerCase() === 'jcode436@gmail.com') {
        const { error: repairError } = await supabase.rpc('make_admin', {
          _email: 'jcode436@gmail.com'
        });
        if (repairError) console.error('Could not repair admin role:', repairError);
      }

      const { data, error } = await supabase.rpc('is_admin', {
        _user_id: user.id
      });

      if (error) {
        console.error('Error checking admin status:', error);
        setIsAdmin(user.email?.toLowerCase() === 'jcode436@gmail.com');
      } else {
        setIsAdmin(Boolean(data) || user.email?.toLowerCase() === 'jcode436@gmail.com');
      }
    } catch (error) {
      console.error('Error checking admin status:', error);
      setIsAdmin(user.email?.toLowerCase() === 'jcode436@gmail.com');
    }
  };

  const signOut = async () => {
    const { error } = await supabase.auth.signOut();
    if (error) {
      console.error('Error signing out:', error);
    }
  };

  useEffect(() => {
    // Set up auth state listener
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        setSession(session);
        setUser(session?.user ?? null);
        setLoading(false);
        
        // Check access when auth state changes
        if (session?.user) {
          setTimeout(() => {
            checkAccess();
            checkAdminStatus();
          }, 0);
        } else {
          setHasAccess(false);
          setIsAdmin(false);
        }
      }
    );

    // Check for existing session
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setUser(session?.user ?? null);
      setLoading(false);
      
      if (session?.user) {
        setTimeout(() => {
          checkAccess();
          checkAdminStatus();
        }, 0);
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (user) {
      checkAccess();
      checkAdminStatus();
    }
  }, [user]);

  const value = {
    user,
    session,
    loading,
    hasAccess,
    isAdmin,
    checkAccess,
    checkAdminStatus,
    signOut
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
