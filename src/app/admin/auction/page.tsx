"use client";

import { useState, useEffect, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabaseClient';
import Image from 'next/image';
import { processImageUrl } from '@/lib/imageUrlHelper';
import { statsFromCsvRow } from '@/lib/auctionPlayerStatsFields';
import {
  PLAYER_CSV_RATING_COLUMNS_LABEL,
  sportRatingsForDb,
  sportRatingsForDbFromCsvRow,
} from '@/lib/sportRatings';

type Tab = 'sessions' | 'teams' | 'players' | 'settings';

interface AuctionSession {
  id: string;
  session_name: string;
  is_complete: boolean;
  created_at: string;
}

interface Team {
  id: number;
  name: string;
  owner_name: string;
  owner_phone?: string | null;
  owner_photo?: string;
  budget: number;
  session_id: string;
  team_number: number;
  logo_url?: string;
}

interface Player {
  id: string;
  name: string;
  photo?: string;
  age?: number;
  skill?: string;
  batting_hand?: string;
  bowling_hand?: string;
  wing?: string;
  flat_no?: string;
  phone?: string;
  category?: string;
  played_s1?: string;
  experience?: string;
  active_sport?: string;
  sport_ratings?: Record<string, number>;
  player_order: number;
  session_id: string;
}

export default function AuctionAdminPage() {
  const router = useRouter();
  const supabase = createClient();
  const [activeTab, setActiveTab] = useState<Tab>('sessions');
  const [authLoading, setAuthLoading] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);

  // Sessions state
  const [sessions, setSessions] = useState<AuctionSession[]>([]);
  const [sessionsLoaded, setSessionsLoaded] = useState(false);
  const [showSessionForm, setShowSessionForm] = useState(false);
  const [editingSession, setEditingSession] = useState<AuctionSession | null>(null);
  const [sessionFormData, setSessionFormData] = useState({
    name: '',
    is_complete: false,
    tournament_logo: '',
    tournament_dates: '',
  });

  // Teams state
  const [teams, setTeams] = useState<Team[]>([]);
  const [selectedSessionForTeams, setSelectedSessionForTeams] = useState<string>('');
  const [showTeamForm, setShowTeamForm] = useState(false);
  const [editingTeam, setEditingTeam] = useState<Team | null>(null);
  const [teamFormData, setTeamFormData] = useState({
    name: '',
    owner_name: '',
    owner_phone: '',
    owner_photo: '',
    budget: '',
    logo_url: '',
  });

  // Players state
  const [players, setPlayers] = useState<Player[]>([]);
  const [selectedSessionForPlayers, setSelectedSessionForPlayers] = useState<string>('');
  const [showPlayerForm, setShowPlayerForm] = useState(false);
  const [editingPlayer, setEditingPlayer] = useState<Player | null>(null);
  const [playerFormData, setPlayerFormData] = useState({
    name: '', photo: '', age: '', skill: '', batting_hand: '', bowling_hand: '', wing: '', flat_no: '', phone: '', category: '', played_s1: '', experience: '', active_sport: '', sport_ratings: '', player_order: ''
  });
  const [uploadingPlayers, setUploadingPlayers] = useState(false);
  const [uploadingTeams, setUploadingTeams] = useState(false);
  const [profileApprovalsByPlayerId, setProfileApprovalsByPlayerId] = useState<
    Record<string, { approver_name: string | null; approver_phone: string; approved_at: string }>
  >({});
  const [playerApprovalFilter, setPlayerApprovalFilter] = useState<'all' | 'approved' | 'pending'>('all');
  const [playerSearch, setPlayerSearch] = useState('');

  // Player assignment state
  const [selectedPlayersForAssignment, setSelectedPlayersForAssignment] = useState<string[]>([]);
  const [showAssignPlayerModal, setShowAssignPlayerModal] = useState(false);
  const [assignTeamId, setAssignTeamId] = useState<string>('');
  const [assignBidAmount, setAssignBidAmount] = useState<string>('');

  // Reset auction state
  const [showResetAuctionModal, setShowResetAuctionModal] = useState(false);
  const [resetStartingBalance, setResetStartingBalance] = useState<string>('');

  // Settings state
  const [selectedSessionForSettings, setSelectedSessionForSettings] = useState<string>('');
  const [settings, setSettings] = useState<any>(null);
  const [settingsFormData, setSettingsFormData] = useState({
    minimum_bid: '5000',
    players_per_team: '11',
    default_bid_increment: '5000',
    bid_increment_1_threshold: '100000',
    bid_increment_1_amount: '10000',
    bid_increment_2_threshold: '200000',
    bid_increment_2_amount: '20000',
    bid_increment_3_threshold: '400000',
    bid_increment_3_amount: '30000',
    bid_increment_4_threshold: '700000',
    bid_increment_4_amount: '50000',
    default_team_budget: '',
    allow_multiple_player_assignment: true
  });
  const [categoryColorMappings, setCategoryColorMappings] = useState<Array<{ category: string, color: string }>>([]);
  const [categoryMinimumBids, setCategoryMinimumBids] = useState<Array<{ category: string, minimumBid: string }>>([]);
  const [categoryLimits, setCategoryLimits] = useState<Array<{ category: string, limit: string }>>([]);

  const [timedSessionMeta, setTimedSessionMeta] = useState<{
    auction_mode?: string | null;
    lot_duration_seconds?: number | null;
    lot_ends_at?: string | null;
  } | null>(null);
  const [lotDurationInput, setLotDurationInput] = useState('120');
  const savedLotDurationRef = useRef<number | null>(null);
  const durationLoadedRef = useRef(false);
  const [timedLotPoll, setTimedLotPoll] = useState<Record<string, unknown> | null>(null);
  const [timedAdminBusy, setTimedAdminBusy] = useState(false);

  const getLoggedInPhone = (): string => {
    try {
      const stored = localStorage.getItem('sf:user');
      if (!stored) return '';
      return (JSON.parse(stored).phone as string) ?? '';
    } catch {
      return '';
    }
  };

  const loadTimedSessionMeta = async (sessionId: string) => {
    durationLoadedRef.current = false;
    const { data } = await supabase
      .from('auction_sessions')
      .select('auction_mode, lot_duration_seconds, lot_ends_at')
      .eq('id', sessionId)
      .maybeSingle();
    setTimedSessionMeta(data ?? null);
    if (data?.lot_duration_seconds) {
      savedLotDurationRef.current = Number(data.lot_duration_seconds);
      setLotDurationInput(String(data.lot_duration_seconds));
    }
    durationLoadedRef.current = true;
  };

  const refreshTimedLotPoll = async (sessionId: string) => {
    const phone = getLoggedInPhone();
    if (!phone) return;
    try {
      const res = await fetch('/api/auction/timed/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, phone }),
      });
      const json = await res.json();
      if (res.ok) setTimedLotPoll(json);
    } catch {
      /* ignore */
    }
  };

  const callTimedAdmin = async (action: string, extra: Record<string, unknown> = {}) => {
    if (!selectedSessionForSettings) {
      alert('Select a session first');
      return;
    }
    const phone = getLoggedInPhone();
    if (!phone) {
      alert('No phone on login — use the admin phone account.');
      return;
    }
    setTimedAdminBusy(true);
    try {
      const res = await fetch('/api/auction/timed/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: selectedSessionForSettings, phone, action, ...extra }),
      });
      const json = await res.json();
      if (!res.ok) {
        alert(json.error || json.message || 'Request failed');
        return;
      }
      if (json.message) alert(json.message);
      await loadTimedSessionMeta(selectedSessionForSettings);
      await refreshTimedLotPoll(selectedSessionForSettings);
    } finally {
      setTimedAdminBusy(false);
    }
  };

  const saveLotDuration = useCallback(async (raw: string) => {
    if (!selectedSessionForSettings) return;
    const seconds = Number(raw);
    if (!Number.isFinite(seconds) || seconds < 30 || seconds > 3600) return;
    if (savedLotDurationRef.current === seconds) return;
    const phone = getLoggedInPhone();
    if (!phone) return;
    try {
      const res = await fetch('/api/auction/timed/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: selectedSessionForSettings,
          phone,
          action: 'set_duration',
          lotDurationSeconds: seconds,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        alert(json.error || json.message || 'Could not save lot duration');
        return;
      }
      savedLotDurationRef.current = seconds;
      setTimedSessionMeta((prev) =>
        prev
          ? {
              ...prev,
              lot_duration_seconds: seconds,
              lot_ends_at: (json.lot_ends_at as string | null | undefined) ?? prev.lot_ends_at,
            }
          : prev
      );
    } catch {
      /* ignore */
    }
  }, [selectedSessionForSettings]);

  useEffect(() => {
    if (!selectedSessionForSettings || timedSessionMeta?.auction_mode !== 'timed_owner') return;
    if (!durationLoadedRef.current) return;
    const handle = window.setTimeout(() => {
      void saveLotDuration(lotDurationInput);
    }, 400);
    return () => window.clearTimeout(handle);
  }, [lotDurationInput, selectedSessionForSettings, timedSessionMeta?.auction_mode, saveLotDuration]);

  // Check authentication
  useEffect(() => {
    const checkAuth = async () => {
      try {
        const storedUser = localStorage.getItem('sf:user');
        if (!storedUser) {
          alert('Please sign in to access admin panel.');
          router.push('/login');
          return;
        }

        const userData = JSON.parse(storedUser);
        const { data: profile, error } = await supabase
          .from('profiles')
          .select('*')
          .eq('user_id', userData.user_id)
          .single();

        if (error || !profile || profile.role !== 'admin') {
          alert('Access denied. This page is for admins only.');
          router.push('/dashboard');
          return;
        }

        setIsAdmin(true);
      } catch (error) {
        console.error('Error checking auth:', error);
        alert('Error checking authentication.');
        router.push('/login');
      } finally {
        setAuthLoading(false);
      }
    };

    checkAuth();
  }, [router, supabase]);

  // Load sessions
  useEffect(() => {
    if (isAdmin) {
      loadSessions();
    }
  }, [isAdmin]);

  // Load teams when session is selected
  useEffect(() => {
    if (selectedSessionForTeams && isAdmin) {
      loadTeams(selectedSessionForTeams);
    }
  }, [selectedSessionForTeams, isAdmin]);

  // Load players when session is selected
  useEffect(() => {
    if (selectedSessionForPlayers && isAdmin) {
      loadPlayers(selectedSessionForPlayers);
    }
  }, [selectedSessionForPlayers, isAdmin]);

  // Load settings when session is selected
  useEffect(() => {
    if (selectedSessionForSettings && isAdmin) {
      loadSettings(selectedSessionForSettings);
      loadTimedSessionMeta(selectedSessionForSettings);
      refreshTimedLotPoll(selectedSessionForSettings);
    }
  }, [selectedSessionForSettings, isAdmin]);

  useEffect(() => {
    if (!selectedSessionForSettings || !isAdmin || timedSessionMeta?.auction_mode !== 'timed_owner') return;
    const id = window.setInterval(() => refreshTimedLotPoll(selectedSessionForSettings), 5000);
    return () => window.clearInterval(id);
  }, [selectedSessionForSettings, isAdmin, timedSessionMeta?.auction_mode]);

  const loadSessions = async () => {
    try {
      const { data, error } = await supabase
        .from('auction_sessions')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) throw error;
      const active = (data || []).filter((session) => !session.is_complete);
      setSessions(active);
      const activeIds = new Set(active.map((session) => session.id));
      setSelectedSessionForTeams((current) => (current && !activeIds.has(current) ? '' : current));
      setSelectedSessionForPlayers((current) => (current && !activeIds.has(current) ? '' : current));
      setSelectedSessionForSettings((current) => (current && !activeIds.has(current) ? '' : current));
    } catch (error) {
      console.error('Error loading sessions:', error);
      alert('Error loading sessions');
    } finally {
      setSessionsLoaded(true);
    }
  };

  const loadTeams = async (sessionId: string) => {
    try {
      const { data, error } = await supabase
        .from('auction_teams')
        .select('*')
        .eq('session_id', sessionId)
        .order('team_number', { ascending: true });

      if (error) throw error;
      setTeams(data || []);
    } catch (error) {
      console.error('Error loading teams:', error);
      alert('Error loading teams');
    }
  };

  const loadPlayers = async (sessionId: string) => {
    try {
      const { data, error } = await supabase
        .from('auction_player_pool')
        .select('*')
        .eq('session_id', sessionId)
        .order('player_order', { ascending: true });

      if (error) throw error;
      setPlayers(data || []);
      await loadProfileApprovals(sessionId);
    } catch (error) {
      console.error('Error loading players:', error);
      alert('Error loading players');
    }
  };

  const loadProfileApprovals = async (sessionId: string) => {
    try {
      const { data, error } = await supabase
        .from('auction_profile_approvals')
        .select('player_pool_id, approver_name, approver_phone, approved_at')
        .eq('session_id', sessionId);

      if (error) {
        if (error.code === '42P01' || error.message?.includes('auction_profile_approvals')) {
          setProfileApprovalsByPlayerId({});
          return;
        }
        throw error;
      }

      const map: Record<string, { approver_name: string | null; approver_phone: string; approved_at: string }> = {};
      for (const row of data ?? []) {
        const id = String(row.player_pool_id);
        map[id] = {
          approver_name: row.approver_name ?? null,
          approver_phone: row.approver_phone,
          approved_at: row.approved_at,
        };
      }
      setProfileApprovalsByPlayerId(map);
    } catch (error) {
      console.error('Error loading profile approvals:', error);
      setProfileApprovalsByPlayerId({});
    }
  };


  const handleCreateSession = async () => {
    try {
      const { data, error } = await supabase
        .from('auction_sessions')
        .insert([{
          session_name: sessionFormData.name,
          is_complete: sessionFormData.is_complete,
          tournament_logo: sessionFormData.tournament_logo || null,
          tournament_dates: sessionFormData.tournament_dates.trim() || null,
        }])
        .select()
        .single();

      if (error) throw error;
      alert('Session created successfully!');
      setShowSessionForm(false);
      setSessionFormData({ name: '', is_complete: false, tournament_logo: '', tournament_dates: '' });
      loadSessions();
    } catch (error: any) {
      console.error('Error creating session:', error);
      alert(`Error creating session: ${error.message}`);
    }
  };

  const handleUpdateSession = async () => {
    if (!editingSession) return;

    try {
      const { error } = await supabase
        .from('auction_sessions')
        .update({
          session_name: sessionFormData.name,
          is_complete: sessionFormData.is_complete,
          tournament_logo: sessionFormData.tournament_logo || null,
          tournament_dates: sessionFormData.tournament_dates.trim() || null,
        })
        .eq('id', editingSession.id);

      if (error) throw error;
      alert('Session updated successfully!');
      setEditingSession(null);
      setShowSessionForm(false);
      setSessionFormData({ name: '', is_complete: false, tournament_logo: '', tournament_dates: '' });
      loadSessions();
    } catch (error: any) {
      console.error('Error updating session:', error);
      alert(`Error updating session: ${error.message}`);
    }
  };

  const handleDeleteSession = async (id: string) => {
    if (!confirm('Are you sure you want to delete this session? This will also delete all associated teams and players.')) return;

    try {
      const { error } = await supabase
        .from('auction_sessions')
        .delete()
        .eq('id', id);

      if (error) throw error;
      alert('Session deleted successfully!');
      loadSessions();
    } catch (error: any) {
      console.error('Error deleting session:', error);
      alert(`Error deleting session: ${error.message}`);
    }
  };

  const handleCreateTeam = async () => {
    if (!selectedSessionForTeams) {
      alert('Please select a session first');
      return;
    }

    try {
      // Get max team_number for this session
      const { data: existingTeams } = await supabase
        .from('auction_teams')
        .select('team_number')
        .eq('session_id', selectedSessionForTeams)
        .order('team_number', { ascending: false })
        .limit(1);

      const nextTeamNumber = existingTeams && existingTeams.length > 0
        ? existingTeams[0].team_number + 1
        : 1;

      const { error } = await supabase
        .from('auction_teams')
        .insert([{
          session_id: selectedSessionForTeams,
          name: teamFormData.name,
          owner_name: teamFormData.owner_name,
          owner_phone: teamFormData.owner_phone.trim() || null,
          owner_photo: teamFormData.owner_photo || null,
          budget: parseFloat(teamFormData.budget) || 1000000,
          team_number: nextTeamNumber,
          logo_url: teamFormData.logo_url || null
        }]);

      if (error) throw error;
      alert('Team created successfully!');
      setShowTeamForm(false);
      setTeamFormData({ name: '', owner_name: '', owner_phone: '', owner_photo: '', budget: '', logo_url: '' });
      loadTeams(selectedSessionForTeams);
    } catch (error: any) {
      console.error('Error creating team:', error);
      alert(`Error creating team: ${error.message}`);
    }
  };

  const handleUpdateTeam = async () => {
    if (!editingTeam) return;

    try {
      const { error } = await supabase
        .from('auction_teams')
        .update({
          name: teamFormData.name,
          owner_name: teamFormData.owner_name,
          owner_phone: teamFormData.owner_phone.trim() || null,
          owner_photo: teamFormData.owner_photo || null,
          budget: parseFloat(teamFormData.budget) || editingTeam.budget,
          logo_url: teamFormData.logo_url || null
        })
        .eq('id', editingTeam.id);

      if (error) throw error;
      alert('Team updated successfully!');
      setEditingTeam(null);
      setShowTeamForm(false);
      setTeamFormData({ name: '', owner_name: '', owner_phone: '', owner_photo: '', budget: '', logo_url: '' });
      loadTeams(selectedSessionForTeams);
    } catch (error: any) {
      console.error('Error updating team:', error);
      alert(`Error updating team: ${error.message}`);
    }
  };

  const handleDeleteTeam = async (id: number) => {
    if (!confirm('Are you sure you want to delete this team?')) return;

    try {
      const { error } = await supabase
        .from('auction_teams')
        .delete()
        .eq('id', id);

      if (error) throw error;
      alert('Team deleted successfully!');
      loadTeams(selectedSessionForTeams);
    } catch (error: any) {
      console.error('Error deleting team:', error);
      alert(`Error deleting team: ${error.message}`);
    }
  };

  const handleDeleteAllTeams = async () => {
    if (!selectedSessionForTeams) {
      alert('Please select a session first');
      return;
    }

    if (!confirm(`Are you sure you want to delete ALL teams for this session? This action cannot be undone.`)) return;
    if (!confirm(`This will delete ${teams.length} team(s). Are you absolutely sure?`)) return;

    try {
      const { error } = await supabase
        .from('auction_teams')
        .delete()
        .eq('session_id', selectedSessionForTeams);

      if (error) throw error;
      alert(`Successfully deleted all ${teams.length} team(s)!`);
      loadTeams(selectedSessionForTeams);
    } catch (error: any) {
      console.error('Error deleting all teams:', error);
      alert(`Error deleting all teams: ${error.message}`);
    }
  };

  const handleCreatePlayer = async () => {
    if (!selectedSessionForPlayers) {
      alert('Please select a session first');
      return;
    }

    try {
      // Get max player_order for this session
      const { data: existingPlayers } = await supabase
        .from('auction_player_pool')
        .select('player_order')
        .eq('session_id', selectedSessionForPlayers)
        .order('player_order', { ascending: false })
        .limit(1);

      const nextPlayerOrder = existingPlayers && existingPlayers.length > 0
        ? existingPlayers[0].player_order + 1
        : 1;

      const { error } = await supabase
        .from('auction_player_pool')
        .insert([{
          session_id: selectedSessionForPlayers,
          name: playerFormData.name,
          photo: playerFormData.photo || null,
          age: playerFormData.age ? parseInt(playerFormData.age) : null,
          skill: playerFormData.skill || null,
          batting_hand: playerFormData.batting_hand || null,
          bowling_hand: playerFormData.bowling_hand || null,
          wing: playerFormData.wing || null,
          flat_no: playerFormData.flat_no || null,
          phone: playerFormData.phone || null,
          category: playerFormData.category || null,
          played_s1: playerFormData.played_s1 || null,
          experience: playerFormData.experience || null,
          active_sport: playerFormData.active_sport || null,
          sport_ratings: sportRatingsForDb(playerFormData.sport_ratings),
          player_order: playerFormData.player_order ? parseInt(playerFormData.player_order) : nextPlayerOrder
        }]);

      if (error) throw error;
      alert('Player created successfully!');
      setShowPlayerForm(false);
      setPlayerFormData({ name: '', photo: '', age: '', skill: '', batting_hand: '', bowling_hand: '', wing: '', flat_no: '', phone: '', category: '', played_s1: '', experience: '', active_sport: '', sport_ratings: '', player_order: '' });
      loadPlayers(selectedSessionForPlayers);
    } catch (error: any) {
      console.error('Error creating player:', error);
      alert(`Error creating player: ${error.message}`);
    }
  };

  const handleUpdatePlayer = async () => {
    if (!editingPlayer) return;

    try {
      const { error } = await supabase
        .from('auction_player_pool')
        .update({
          name: playerFormData.name,
          photo: playerFormData.photo || null,
          age: playerFormData.age ? parseInt(playerFormData.age) : null,
          skill: playerFormData.skill || null,
          batting_hand: playerFormData.batting_hand || null,
          played_s1: playerFormData.played_s1 || null,
          experience: playerFormData.experience || null,
          active_sport: playerFormData.active_sport || null,
          sport_ratings: sportRatingsForDb(playerFormData.sport_ratings),
          player_order: playerFormData.player_order ? parseInt(playerFormData.player_order) : editingPlayer.player_order
        })
        .eq('id', editingPlayer.id);

      if (error) throw error;
      alert('Player updated successfully!');
      setEditingPlayer(null);
      setShowPlayerForm(false);
      setPlayerFormData({ name: '', photo: '', age: '', skill: '', batting_hand: '', bowling_hand: '', wing: '', flat_no: '', phone: '', category: '', played_s1: '', experience: '', active_sport: '', sport_ratings: '', player_order: '' });
      loadPlayers(selectedSessionForPlayers);
    } catch (error: any) {
      console.error('Error updating player:', error);
      alert(`Error updating player: ${error.message}`);
    }
  };

  const handleDeletePlayer = async (id: string) => {
    if (!confirm('Are you sure you want to delete this player?')) return;

    try {
      const { error } = await supabase
        .from('auction_player_pool')
        .delete()
        .eq('id', id);

      if (error) throw error;
      alert('Player deleted successfully!');
      loadPlayers(selectedSessionForPlayers);
    } catch (error: any) {
      console.error('Error deleting player:', error);
      alert(`Error deleting player: ${error.message}`);
    }
  };

  const handleDeleteAllPlayers = async () => {
    if (!selectedSessionForPlayers) {
      alert('Please select a session first');
      return;
    }

    if (!confirm(`Are you sure you want to delete ALL players for this session? This action cannot be undone.`)) return;
    if (!confirm(`This will delete ${players.length} player(s). Are you absolutely sure?`)) return;

    try {
      const { error } = await supabase
        .from('auction_player_pool')
        .delete()
        .eq('session_id', selectedSessionForPlayers);

      if (error) throw error;
      alert(`Successfully deleted all ${players.length} player(s)!`);
      loadPlayers(selectedSessionForPlayers);
    } catch (error: any) {
      console.error('Error deleting all players:', error);
      alert(`Error deleting all players: ${error.message}`);
    }
  };

  const handleAssignPlayersToTeam = async () => {
    if (!selectedSessionForPlayers) {
      alert('Please select a session first');
      return;
    }

    if (selectedPlayersForAssignment.length === 0) {
      alert('Please select at least one player to assign');
      return;
    }

    if (!assignTeamId) {
      alert('Please select a team');
      return;
    }

    const bidAmount = parseFloat(assignBidAmount) || 0;
    if (bidAmount <= 0) {
      alert('Please enter a valid bid amount');
      return;
    }

    try {
      // Get team details
      const { data: teamData, error: teamError } = await supabase
        .from('auction_teams')
        .select('id, budget, name')
        .eq('id', assignTeamId)
        .eq('session_id', selectedSessionForPlayers)
        .single();

      if (teamError || !teamData) {
        throw new Error('Team not found');
      }

      // Get player names from IDs first
      const selectedPlayerNames = players
        .filter(p => selectedPlayersForAssignment.includes(p.id))
        .map(p => p.name);

      // Check if team has enough budget for all players
      const totalCost = bidAmount * selectedPlayerNames.length;
      if (teamData.budget < totalCost) {
        alert(`Insufficient budget. Required: ₹${totalCost.toLocaleString()}, Available: ₹${teamData.budget.toLocaleString()}`);
        return;
      }

      // Get player details from pool
      const { data: playerPoolData, error: poolError } = await supabase
        .from('auction_player_pool')
        .select('*')
        .eq('session_id', selectedSessionForPlayers)
        .in('name', selectedPlayerNames);

      if (poolError || !playerPoolData || playerPoolData.length !== selectedPlayerNames.length) {
        throw new Error('Some players not found in pool');
      }

      // Check if players are already assigned
      const { data: existingPlayers, error: existingError } = await supabase
        .from('auction_players')
        .select('player_name')
        .eq('session_id', selectedSessionForPlayers)
        .in('player_name', selectedPlayerNames);

      if (existingError) {
        throw existingError;
      }

      if (existingPlayers && existingPlayers.length > 0) {
        const alreadyAssigned = existingPlayers.map(p => p.player_name).join(', ');
        alert(`Some players are already assigned: ${alreadyAssigned}`);
        return;
      }

      // Insert players into auction_players table
      const playersToInsert = playerPoolData.map((player: any) => ({
        session_id: selectedSessionForPlayers,
        team_id: assignTeamId,
        player_name: player.name,
        player_pool_id: player.id,
        player_category: player.category || 'Regular',
        bid_amount: bidAmount,
        payment_status: 'Y', // Default to paid
        gender: (player as any).gender || 'M', // Default if not in schema
        runs: (player as any).runs || 0,
        strike_rate: (player as any).strike_rate || 0,
        wickets: (player as any).wickets || 0,
        average: (player as any).average || 0,
        catch_count: (player as any).catch_count || 0,
        ro: (player as any).ro || 0,
        mvp: (player as any).mvp || 0
      }));

      const { error: insertError } = await supabase
        .from('auction_players')
        .insert(playersToInsert);

      if (insertError) {
        throw insertError;
      }

      // Update team budget
      const newBudget = Number(teamData.budget) - totalCost;
      const { error: updateError } = await supabase
        .from('auction_teams')
        .update({ budget: newBudget })
        .eq('id', assignTeamId);

      if (updateError) {
        throw updateError;
      }

      alert(`Successfully assigned ${selectedPlayerNames.length} player(s) to ${teamData.name}!`);
      setShowAssignPlayerModal(false);
      setSelectedPlayersForAssignment([]);
      setAssignTeamId('');
      setAssignBidAmount('');
      loadPlayers(selectedSessionForPlayers);
      loadTeams(selectedSessionForPlayers);
    } catch (error: any) {
      console.error('Error assigning players:', error);
      alert(`Error assigning players: ${error.message}`);
    }
  };

  const handleResetAuction = async () => {
    if (!selectedSessionForSettings) {
      alert('Please select a session first');
      return;
    }

    const balance = parseFloat(resetStartingBalance);
    if (!resetStartingBalance || balance <= 0) {
      alert('Please enter a valid starting balance');
      return;
    }

    if (!confirm(`Are you absolutely sure you want to reset the auction? This will:\n- Delete all bought players\n- Delete all skipped players\n- Reset auction index to 0\n- Set all teams' budgets to ₹${balance.toLocaleString()}\n\nThis action cannot be undone!`)) {
      return;
    }

    try {
      // Delete all bought players
      const { error: deletePlayersError } = await supabase
        .from('auction_players')
        .delete()
        .eq('session_id', selectedSessionForSettings);

      if (deletePlayersError) {
        throw deletePlayersError;
      }

      // Delete all skipped players
      const { error: deleteSkippedError } = await supabase
        .from('auction_skipped_players')
        .delete()
        .eq('session_id', selectedSessionForSettings);

      if (deleteSkippedError) {
        // Table might not exist, log but don't fail
        console.warn('Error deleting skipped players (table may not exist):', deleteSkippedError);
      }

      // Reset auction session
      const { error: updateSessionError } = await supabase
        .from('auction_sessions')
        .update({
          current_player_index: 0,
          is_complete: false,
          is_skipped_players_mode: false,
          current_bid_amount: null,
          current_bid_team_id: null,
          sold_player_info: null
        })
        .eq('id', selectedSessionForSettings);

      if (updateSessionError) {
        throw updateSessionError;
      }

      // Update all teams' budgets
      const { error: updateTeamsError } = await supabase
        .from('auction_teams')
        .update({ budget: balance })
        .eq('session_id', selectedSessionForSettings);

      if (updateTeamsError) {
        throw updateTeamsError;
      }

      alert(`Auction reset successfully! All teams' budgets set to ₹${balance.toLocaleString()}`);
      setShowResetAuctionModal(false);
      setResetStartingBalance('');

      // Reload data
      if (selectedSessionForPlayers === selectedSessionForSettings) {
        loadPlayers(selectedSessionForPlayers);
      }
      if (selectedSessionForTeams === selectedSessionForSettings) {
        loadTeams(selectedSessionForTeams);
      }
      loadSettings(selectedSessionForSettings);
    } catch (error: any) {
      console.error('Error resetting auction:', error);
      alert(`Error resetting auction: ${error.message}`);
    }
  };

  const handleTeamFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    if (!selectedSessionForTeams) {
      alert('Please select a session first');
      event.target.value = ''; // Reset file input
      return;
    }

    if (!file.name.endsWith('.csv')) {
      alert('Please upload a CSV file');
      event.target.value = ''; // Reset file input
      return;
    }

    setUploadingTeams(true);

    try {
      const text = await file.text();
      const teams = parseCSV(text);

      if (teams.length === 0) {
        alert('No teams found in the CSV file');
        setUploadingTeams(false);
        event.target.value = ''; // Reset file input
        return;
      }

      // Get all existing team_number values for this session to avoid duplicates
      const { data: existingTeams } = await supabase
        .from('auction_teams')
        .select('team_number')
        .eq('session_id', selectedSessionForTeams);

      const existingNumbers = new Set(
        (existingTeams || []).map(t => t.team_number).filter(n => n != null)
      );

      // Find the maximum team_number to start from
      const maxNumber = existingNumbers.size > 0
        ? Math.max(...Array.from(existingNumbers))
        : 0;

      let nextAvailableNumber = maxNumber + 1;

      // Prepare teams for insertion
      const teamsToInsert = teams.map((team) => {
        let teamNumber: number;

        // Auto-assign team number sequentially
        while (existingNumbers.has(nextAvailableNumber)) {
          nextAvailableNumber++;
        }
        teamNumber = nextAvailableNumber;
        existingNumbers.add(nextAvailableNumber);
        nextAvailableNumber++;

        return {
          session_id: selectedSessionForTeams,
          name: team.name || '',
          owner_name: team.owner_name || null,
          owner_phone: team.owner_phone || null,
          owner_photo: team.owner_photo || null,
          budget: team.budget ? parseFloat(team.budget) : 111000,
          team_number: teamNumber,
          logo_url: team.logo_url || null
        };
      });

      // Insert teams in batches
      const batchSize = 50;
      let successCount = 0;
      let errorCount = 0;

      for (let i = 0; i < teamsToInsert.length; i += batchSize) {
        const batch = teamsToInsert.slice(i, i + batchSize);
        const { error } = await supabase
          .from('auction_teams')
          .insert(batch);

        if (error) {
          console.error('Error inserting batch:', error);
          errorCount += batch.length;
        } else {
          successCount += batch.length;
        }
      }

      if (errorCount > 0) {
        alert(`Uploaded ${successCount} teams. ${errorCount} teams failed to upload.`);
      } else {
        alert(`Successfully uploaded ${successCount} teams!`);
      }

      loadTeams(selectedSessionForTeams);
    } catch (error: any) {
      console.error('Error uploading teams:', error);
      alert(`Error uploading teams: ${error.message}`);
    } finally {
      setUploadingTeams(false);
      event.target.value = ''; // Reset file input
    }
  };

  const parseCsvLine = (line: string): string[] => {
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    let braceDepth = 0;

    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"') {
          if (line[i + 1] === '"') {
            current += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          current += ch;
        }
        continue;
      }
      if (ch === '"') {
        inQuotes = true;
        continue;
      }
      if (ch === '{') {
        braceDepth += 1;
        current += ch;
        continue;
      }
      if (ch === '}' && braceDepth > 0) {
        braceDepth -= 1;
        current += ch;
        continue;
      }
      if (ch === ',' && braceDepth === 0) {
        cells.push(current.trim());
        current = '';
        continue;
      }
      current += ch;
    }
    cells.push(current.trim());
    return cells;
  };

  const parseCSV = (csvText: string): any[] => {
    const lines = csvText.replace(/^\uFEFF/, '').split(/\r?\n/).filter(line => line.trim());
    if (lines.length < 2) return [];

    const headers = parseCsvLine(lines[0]).map(h => h.trim());
    const players: any[] = [];

    for (let i = 1; i < lines.length; i++) {
      const values = parseCsvLine(lines[i]);
      if (values.length === 0 || !values[0]) continue;

      const player: any = {};
      headers.forEach((header, index) => {
        if (!header) return;
        player[header] = values[index] || '';
      });
      players.push(player);
    }

    return players;
  };

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    if (!selectedSessionForPlayers) {
      alert('Please select a session first');
      event.target.value = ''; // Reset file input
      return;
    }

    if (!file.name.endsWith('.csv')) {
      alert('Please upload a CSV file');
      event.target.value = ''; // Reset file input
      return;
    }

    setUploadingPlayers(true);

    try {
      const text = await file.text();
      const players = parseCSV(text);

      if (players.length === 0) {
        alert('No players found in the CSV file');
        setUploadingPlayers(false);
        event.target.value = ''; // Reset file input
        return;
      }

      // Get all existing player_order values for this session to avoid duplicates
      const { data: existingPlayers } = await supabase
        .from('auction_player_pool')
        .select('player_order')
        .eq('session_id', selectedSessionForPlayers);

      const existingOrders = new Set(
        (existingPlayers || []).map(p => p.player_order).filter(o => o != null)
      );

      // Find the maximum player_order to start from
      const maxOrder = existingOrders.size > 0
        ? Math.max(...Array.from(existingOrders))
        : 0;

      let nextAvailableOrder = maxOrder + 1;

      // Prepare players for insertion
      const playersToInsert = players.map((player) => {
        let playerOrder: number;

        // If player_order is provided in CSV, try to use it
        if (player.player_order && player.player_order.trim() !== '') {
          const requestedOrder = parseInt(player.player_order);
          // Check if this order is already taken
          if (!existingOrders.has(requestedOrder) && requestedOrder > 0) {
            playerOrder = requestedOrder;
            existingOrders.add(requestedOrder); // Mark as used
          } else {
            // Order is taken, find next available
            while (existingOrders.has(nextAvailableOrder)) {
              nextAvailableOrder++;
            }
            playerOrder = nextAvailableOrder;
            existingOrders.add(nextAvailableOrder);
            nextAvailableOrder++;
          }
        } else {
          // No order specified, find next available
          while (existingOrders.has(nextAvailableOrder)) {
            nextAvailableOrder++;
          }
          playerOrder = nextAvailableOrder;
          existingOrders.add(nextAvailableOrder);
          nextAvailableOrder++;
        }

        // Normalize played_s1 to match check constraint (must be 'Yes' or 'No')
        let normalizedPlayedS1: string | null = null;
        if (player.played_s1) {
          const playedS1Lower = player.played_s1.trim().toLowerCase();
          if (playedS1Lower === 'yes' || playedS1Lower === 'y' || playedS1Lower === '1' || playedS1Lower === 'true') {
            normalizedPlayedS1 = 'Yes';
          } else if (playedS1Lower === 'no' || playedS1Lower === 'n' || playedS1Lower === '0' || playedS1Lower === 'false') {
            normalizedPlayedS1 = 'No';
          }
          // If it doesn't match any expected value, set to null
        }

        const stats = statsFromCsvRow(player as Record<string, unknown>);

        return {
          session_id: selectedSessionForPlayers,
          name: player.name || '',
          photo: player.photo || null,
          age: player.age ? parseInt(player.age) : null,
          skill: player.skill || null,
          batting_hand: stats.batting_hand,
          bowling_hand: stats.bowling_hand,
          wing: stats.wing,
          flat_no: player.flat_no || null,
          phone: player.phone || null,
          category: player.category || null,
          played_s1: normalizedPlayedS1,
          experience: player.experience || null,
          active_sport: player.active_sport || null,
          sport_ratings: sportRatingsForDbFromCsvRow(player),
          player_order: playerOrder
        };
      });

      // Insert players in batches to avoid overwhelming the database
      const batchSize = 50;
      let successCount = 0;
      let errorCount = 0;

      for (let i = 0; i < playersToInsert.length; i += batchSize) {
        const batch = playersToInsert.slice(i, i + batchSize);
        const { error } = await supabase
          .from('auction_player_pool')
          .insert(batch);

        if (error) {
          console.error('Error inserting batch:', error);
          errorCount += batch.length;
        } else {
          successCount += batch.length;
        }
      }

      if (errorCount > 0) {
        alert(`Uploaded ${successCount} players. ${errorCount} players failed to upload.`);
      } else {
        alert(`Successfully uploaded ${successCount} players!`);
      }

      loadPlayers(selectedSessionForPlayers);
    } catch (error: any) {
      console.error('Error uploading players:', error);
      alert(`Error uploading players: ${error.message}`);
    } finally {
      setUploadingPlayers(false);
      event.target.value = ''; // Reset file input
    }
  };

  const loadSettings = async (sessionId: string) => {
    try {
      const { data, error } = await supabase
        .from('auction_settings')
        .select('*')
        .eq('session_id', sessionId)
        .single();

      if (error && error.code !== 'PGRST116') { // PGRST116 = no rows returned
        throw error;
      }

      if (data) {
        setSettings(data);
        setSettingsFormData({
          minimum_bid: data.minimum_bid?.toString() || '5000',
          players_per_team: data.players_per_team?.toString() || '11',
          default_bid_increment: data.default_bid_increment?.toString() || '5000',
          bid_increment_1_threshold: data.bid_increment_1_threshold?.toString() || '100000',
          bid_increment_1_amount: data.bid_increment_1_amount?.toString() || '10000',
          bid_increment_2_threshold: data.bid_increment_2_threshold?.toString() || '200000',
          bid_increment_2_amount: data.bid_increment_2_amount?.toString() || '20000',
          bid_increment_3_threshold: data.bid_increment_3_threshold?.toString() || '400000',
          bid_increment_3_amount: data.bid_increment_3_amount?.toString() || '30000',
          bid_increment_4_threshold: data.bid_increment_4_threshold?.toString() || '700000',
          bid_increment_4_amount: data.bid_increment_4_amount?.toString() || '50000',
          default_team_budget: data.default_team_budget?.toString() || '',
          allow_multiple_player_assignment: data.allow_multiple_player_assignment !== undefined ? data.allow_multiple_player_assignment : true
        });
        // Load category color mappings
        if (data.category_color_mapping && typeof data.category_color_mapping === 'object') {
          const mappings = Object.entries(data.category_color_mapping).map(([category, color]) => ({
            category,
            color: color as string
          }));
          setCategoryColorMappings(mappings);
        } else {
          setCategoryColorMappings([]);
        }
        // Load category minimum bids
        if (data.category_minimum_bids && typeof data.category_minimum_bids === 'object') {
          const minimumBids = Object.entries(data.category_minimum_bids).map(([category, minimumBid]) => ({
            category,
            minimumBid: minimumBid ? minimumBid.toString() : ''
          }));
          setCategoryMinimumBids(minimumBids);
        } else {
          setCategoryMinimumBids([]);
        }
        // Load category limits
        if (data.category_limits && typeof data.category_limits === 'object') {
          const limits = Object.entries(data.category_limits).map(([category, limit]) => ({
            category,
            limit: limit ? limit.toString() : ''
          }));
          setCategoryLimits(limits);
        } else {
          setCategoryLimits([]);
        }
      } else {
        // No settings found, use defaults
        setSettings(null);
        setSettingsFormData({
          minimum_bid: '5000',
          players_per_team: '11',
          default_bid_increment: '5000',
          bid_increment_1_threshold: '100000',
          bid_increment_1_amount: '10000',
          bid_increment_2_threshold: '200000',
          bid_increment_2_amount: '20000',
          bid_increment_3_threshold: '400000',
          bid_increment_3_amount: '30000',
          bid_increment_4_threshold: '700000',
          bid_increment_4_amount: '50000',
          default_team_budget: '',
          allow_multiple_player_assignment: true
        });
        setCategoryColorMappings([]);
        setCategoryMinimumBids([]);
        setCategoryLimits([]);
      }
    } catch (error) {
      console.error('Error loading settings:', error);
      alert('Error loading settings');
    }
  };

  const handleSaveSettings = async () => {
    if (!selectedSessionForSettings) {
      alert('Please select a session first');
      return;
    }

    try {
      // Convert category color mappings array to object
      const categoryColorMappingObj: Record<string, string> = {};
      categoryColorMappings.forEach(({ category, color }) => {
        if (category.trim()) {
          categoryColorMappingObj[category.trim()] = color;
        }
      });

      // Convert category minimum bids array to object (only include non-empty minimum bids)
      const categoryMinimumBidsObj: Record<string, number> = {};
      categoryMinimumBids.forEach(({ category, minimumBid }) => {
        if (category.trim() && minimumBid.trim()) {
          const minimumBidNum = parseFloat(minimumBid.trim());
          if (!isNaN(minimumBidNum) && minimumBidNum > 0) {
            categoryMinimumBidsObj[category.trim()] = minimumBidNum;
          }
        }
      });

      // Convert category limits array to object (only include non-empty limits)
      const categoryLimitsObj: Record<string, number> = {};
      categoryLimits.forEach(({ category, limit }) => {
        if (category.trim() && limit.trim()) {
          const limitNum = parseInt(limit.trim());
          if (!isNaN(limitNum) && limitNum > 0) {
            categoryLimitsObj[category.trim()] = limitNum;
          }
        }
      });

      const settingsData = {
        session_id: selectedSessionForSettings,
        minimum_bid: parseFloat(settingsFormData.minimum_bid) || 5000,
        players_per_team: parseInt(settingsFormData.players_per_team) || 11,
        default_bid_increment: parseFloat(settingsFormData.default_bid_increment) || 5000,
        bid_increment_1_threshold: parseFloat(settingsFormData.bid_increment_1_threshold) || 100000,
        bid_increment_1_amount: parseFloat(settingsFormData.bid_increment_1_amount) || 10000,
        bid_increment_2_threshold: parseFloat(settingsFormData.bid_increment_2_threshold) || 200000,
        bid_increment_2_amount: parseFloat(settingsFormData.bid_increment_2_amount) || 20000,
        bid_increment_3_threshold: parseFloat(settingsFormData.bid_increment_3_threshold) || 400000,
        bid_increment_3_amount: parseFloat(settingsFormData.bid_increment_3_amount) || 30000,
        bid_increment_4_threshold: parseFloat(settingsFormData.bid_increment_4_threshold) || 700000,
        bid_increment_4_amount: parseFloat(settingsFormData.bid_increment_4_amount) || 50000,
        category_color_mapping: categoryColorMappingObj,
        category_minimum_bids: categoryMinimumBidsObj,
        category_limits: categoryLimitsObj,
        default_team_budget: settingsFormData.default_team_budget ? parseFloat(settingsFormData.default_team_budget) : null,
        allow_multiple_player_assignment: settingsFormData.allow_multiple_player_assignment,
        updated_at: new Date().toISOString()
      };

      if (settings) {
        // Update existing settings
        const { error } = await supabase
          .from('auction_settings')
          .update(settingsData)
          .eq('session_id', selectedSessionForSettings);

        if (error) throw error;
        alert('Settings updated successfully!');
      } else {
        // Create new settings
        const { error } = await supabase
          .from('auction_settings')
          .insert([settingsData]);

        if (error) throw error;
        alert('Settings created successfully!');
      }

      loadSettings(selectedSessionForSettings);
    } catch (error: any) {
      console.error('Error saving settings:', error);
      alert(`Error saving settings: ${error.message}`);
    }
  };

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#0F172A] flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-[#E11D48] mx-auto"></div>
          <p className="mt-4" style={{ color: '#E5E7EB' }}>Loading admin panel...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen w-full" style={{ backgroundColor: '#0F172A' }}>
      <div className="w-full max-w-7xl mx-auto p-6 lg:p-8 xl:p-10">
        {/* Header */}
        <div className="mb-6">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-4">
            <h1 className="text-2xl md:text-3xl lg:text-4xl font-bold" style={{ color: '#E5E7EB' }}>Auction Admin Dashboard</h1>
            <button
              onClick={() => router.push('/dashboard')}
              className="px-4 py-2 rounded-lg font-semibold transition-colors w-full md:w-auto"
              style={{ backgroundColor: '#1F2937', color: '#E5E7EB' }}
            >
              Back to Dashboard
            </button>
          </div>

          {/* Tabs */}
          <div className="flex gap-2 border-b overflow-x-auto" style={{ borderColor: '#1F2937' }}>
            {(['sessions', 'teams', 'players', 'settings'] as Tab[]).map((tab) => (
              <button
                key={tab}
                onClick={() => setActiveTab(tab)}
                className={`px-4 py-2 md:px-6 md:py-3 font-semibold transition-colors capitalize whitespace-nowrap ${activeTab === tab ? 'border-b-2' : ''
                  }`}
                style={{
                  color: activeTab === tab ? '#E11D48' : '#9CA3AF',
                  borderColor: activeTab === tab ? '#E11D48' : 'transparent'
                }}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>

        {/* Sessions Tab */}
        {activeTab === 'sessions' && (
          <div>
            <div className="flex flex-col md:flex-row md:justify-between md:items-center gap-4 mb-6">
              <h2 className="text-xl md:text-2xl lg:text-3xl font-bold" style={{ color: '#E5E7EB' }}>Auction Sessions</h2>
              <button
                onClick={() => {
                  setEditingSession(null);
                  setSessionFormData({ name: '', is_complete: false, tournament_logo: '', tournament_dates: '' });
                  setShowSessionForm(true);
                }}
                className="px-4 py-2 md:px-6 md:py-3 rounded-lg font-semibold transition-colors w-full md:w-auto"
                style={{ backgroundColor: '#E11D48', color: '#E5E7EB' }}
              >
                + Create Session
              </button>
            </div>

            {showSessionForm && (
              <div className="mb-6 p-4 md:p-6 rounded-lg border" style={{ backgroundColor: '#111827', borderColor: '#1F2937' }}>
                <h3 className="text-lg md:text-xl font-semibold mb-4" style={{ color: '#E5E7EB' }}>
                  {editingSession ? 'Edit Session' : 'Create New Session'}
                </h3>
                <div className="space-y-4">
                  <div>
                    <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Session Name</label>
                    <input
                      type="text"
                      value={sessionFormData.name}
                      onChange={(e) => setSessionFormData({ ...sessionFormData, name: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border"
                      style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                      placeholder="e.g., MBBL Season 4 - Men"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Tournament Logo URL (Google Drive or direct link)</label>
                    <input
                      type="text"
                      value={sessionFormData.tournament_logo}
                      onChange={(e) => setSessionFormData({ ...sessionFormData, tournament_logo: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border"
                      style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                      placeholder="https://drive.google.com/..."
                    />
                    <p className="text-xs mt-1" style={{ color: '#9CA3AF' }}>
                      Paste a Google Drive share link or direct image URL. Make sure the file is publicly accessible.
                    </p>
                  </div>
                  <div>
                    <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>
                      Tournament dates (shown on player profile)
                    </label>
                    <textarea
                      value={sessionFormData.tournament_dates}
                      onChange={(e) => setSessionFormData({ ...sessionFormData, tournament_dates: e.target.value })}
                      rows={4}
                      className="w-full px-3 py-2 rounded-lg border resize-y text-sm"
                      style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                      placeholder={'9/1/27, 10/1/27 indoor\n16/1/27, 17/1/27 outdoor\nJan 2027'}
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={sessionFormData.is_complete}
                      onChange={(e) => setSessionFormData({ ...sessionFormData, is_complete: e.target.checked })}
                      className="w-4 h-4"
                    />
                    <label className="text-sm" style={{ color: '#E5E7EB' }}>Mark as Complete</label>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={editingSession ? handleUpdateSession : handleCreateSession}
                      className="px-4 py-2 rounded-lg font-semibold transition-colors"
                      style={{ backgroundColor: '#E11D48', color: '#E5E7EB' }}
                    >
                      {editingSession ? 'Update' : 'Create'}
                    </button>
                    <button
                      onClick={() => {
                        setShowSessionForm(false);
                        setEditingSession(null);
                        setSessionFormData({ name: '', is_complete: false, tournament_logo: '', tournament_dates: '' });
                      }}
                      className="px-4 py-2 rounded-lg font-semibold transition-colors"
                      style={{ backgroundColor: '#1F2937', color: '#9CA3AF' }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </div>
            )}

            {sessionsLoaded && sessions.length === 0 && (
              <p className="text-sm" style={{ color: '#9CA3AF' }}>No active sessions.</p>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {sessions.map((session) => (
                <div
                  key={session.id}
                  className="p-4 md:p-6 rounded-lg border flex flex-col md:flex-row md:justify-between md:items-center gap-4"
                  style={{ backgroundColor: '#111827', borderColor: '#1F2937' }}
                >
                  <div className="flex-1">
                    <h3 className="text-lg md:text-xl font-semibold mb-2" style={{ color: '#E5E7EB' }}>{session.session_name}</h3>
                    <p className="text-sm md:text-base" style={{ color: '#9CA3AF' }}>
                      Status: <span className={session.is_complete ? 'text-red-500' : 'text-green-500'}>{session.is_complete ? 'Complete' : 'Active'}</span>
                    </p>
                    <p className="text-sm md:text-base" style={{ color: '#9CA3AF' }}>
                      Created: {new Date(session.created_at).toLocaleDateString()}
                    </p>
                  </div>
                  <div className="flex gap-2 flex-shrink-0">
                    <button
                      onClick={() => {
                        setEditingSession(session);
                        setSessionFormData({ 
                          name: session.session_name, 
                          is_complete: session.is_complete,
                          tournament_logo: (session as any).tournament_logo || '',
                          tournament_dates: (session as any).tournament_dates || '',
                        });
                        setShowSessionForm(true);
                      }}
                      className="px-4 py-2 rounded text-sm md:text-base font-medium transition-colors"
                      style={{ backgroundColor: '#1F2937', color: '#E5E7EB' }}
                    >
                      Edit
                    </button>
                    <button
                      onClick={() => handleDeleteSession(session.id)}
                      className="px-4 py-2 rounded text-sm md:text-base font-medium transition-colors"
                      style={{ backgroundColor: '#E11D48', color: '#E5E7EB' }}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Teams Tab */}
        {activeTab === 'teams' && (
          <div>
            <div className="mb-4 md:mb-6">
              <label className="block text-sm md:text-base font-medium mb-2" style={{ color: '#E5E7EB' }}>Select Session</label>
              <select
                value={selectedSessionForTeams}
                onChange={(e) => setSelectedSessionForTeams(e.target.value)}
                className="w-full md:w-80 lg:w-96 px-3 py-2 md:px-4 md:py-3 rounded-lg border text-sm md:text-base"
                style={{ backgroundColor: '#111827', borderColor: '#1F2937', color: '#E5E7EB' }}
              >
                <option value="">Select a session...</option>
                {sessions.map((session) => (
                  <option key={session.id} value={session.id}>{session.session_name}</option>
                ))}
              </select>
            </div>

            {selectedSessionForTeams && (
              <>
                <div className="flex flex-col md:flex-row md:justify-between md:items-center gap-4 mb-6">
                  <h2 className="text-xl md:text-2xl lg:text-3xl font-bold" style={{ color: '#E5E7EB' }}>Teams</h2>
                  <div className="flex flex-col sm:flex-row gap-2 w-full md:w-auto">
                    <a
                      href="/team_upload_template.csv"
                      download="team_upload_template.csv"
                      className="px-4 py-2 md:px-6 md:py-3 rounded-lg font-semibold transition-colors text-center w-full md:w-auto"
                      style={{ backgroundColor: '#1F2937', color: '#E5E7EB', border: '1px solid #1F2937' }}
                    >
                      Download Template
                    </a>
                    <label
                      className="px-4 py-2 md:px-6 md:py-3 rounded-lg font-semibold transition-colors text-center w-full md:w-auto cursor-pointer"
                      style={{ backgroundColor: '#22C55E', color: '#E5E7EB' }}
                    >
                      {uploadingTeams ? 'Uploading...' : 'Upload CSV'}
                      <input
                        type="file"
                        accept=".csv"
                        onChange={handleTeamFileUpload}
                        disabled={uploadingTeams}
                        className="hidden"
                      />
                    </label>
                    <button
                      onClick={() => {
                        setEditingTeam(null);
                        setTeamFormData({
                          name: '',
                          owner_name: '',
                          owner_phone: '',
                          owner_photo: '',
                          budget: '1000000',
                          logo_url: '',
                        });
                        setShowTeamForm(true);
                      }}
                      className="px-4 py-2 md:px-6 md:py-3 rounded-lg font-semibold transition-colors w-full md:w-auto"
                      style={{ backgroundColor: '#E11D48', color: '#E5E7EB' }}
                    >
                      Add Team
                    </button>
                    {teams.length > 0 && (
                      <button
                        onClick={handleDeleteAllTeams}
                        className="px-4 py-2 md:px-6 md:py-3 rounded-lg font-semibold transition-colors w-full md:w-auto"
                        style={{ backgroundColor: '#DC2626', color: '#E5E7EB' }}
                      >
                        Delete All Teams
                      </button>
                    )}
                  </div>
                </div>

                {showTeamForm && (
                  <div className="mb-6 p-4 md:p-6 rounded-lg border" style={{ backgroundColor: '#111827', borderColor: '#1F2937' }}>
                    <h3 className="text-lg md:text-xl font-semibold mb-4 md:mb-6" style={{ color: '#E5E7EB' }}>
                      {editingTeam ? 'Edit Team' : 'Add New Team'}
                    </h3>
                    <div className="space-y-4">
                      <div>
                        <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Team Name</label>
                        <input
                          type="text"
                          value={teamFormData.name}
                          onChange={(e) => setTeamFormData({ ...teamFormData, name: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg border"
                          style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Owner Name</label>
                        <input
                          type="text"
                          value={teamFormData.owner_name}
                          onChange={(e) => setTeamFormData({ ...teamFormData, owner_name: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg border"
                          style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Owner phone (timed bidding)</label>
                        <input
                          type="text"
                          value={teamFormData.owner_phone}
                          onChange={(e) => setTeamFormData({ ...teamFormData, owner_phone: e.target.value })}
                          placeholder="+91-XXXXXXXXXX (same as owner login)"
                          className="w-full px-3 py-2 rounded-lg border"
                          style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                        />
                        <p className="text-xs mt-1" style={{ color: '#9CA3AF' }}>
                          Required for timed owner mode — must match the phone the owner uses to sign in.
                        </p>
                      </div>
                      <div>
                        <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Owner Photo URL</label>
                        <input
                          type="text"
                          value={teamFormData.owner_photo}
                          onChange={(e) => setTeamFormData({ ...teamFormData, owner_photo: e.target.value })}
                          placeholder="Enter owner photo URL (Google Drive link or direct URL)"
                          className="w-full px-3 py-2 rounded-lg border"
                          style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Initial Budget (₹)</label>
                        <input
                          type="number"
                          value={teamFormData.budget}
                          onChange={(e) => setTeamFormData({ ...teamFormData, budget: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg border"
                          style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                          placeholder="1000000"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Logo URL (Google Drive or direct link)</label>
                        <input
                          type="text"
                          value={teamFormData.logo_url}
                          onChange={(e) => setTeamFormData({ ...teamFormData, logo_url: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg border"
                          style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                          placeholder="https://drive.google.com/..."
                        />
                        <p className="text-xs mt-1" style={{ color: '#9CA3AF' }}>
                          Paste a Google Drive share link or direct image URL. Make sure the file is publicly accessible.
                        </p>
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={editingTeam ? handleUpdateTeam : handleCreateTeam}
                          className="px-4 py-2 rounded-lg font-semibold transition-colors"
                          style={{ backgroundColor: '#E11D48', color: '#E5E7EB' }}
                        >
                          {editingTeam ? 'Update' : 'Create'}
                        </button>
                        <button
                          onClick={() => {
                            setShowTeamForm(false);
                            setEditingTeam(null);
                            setTeamFormData({
                              name: '',
                              owner_name: '',
                              owner_phone: '',
                              owner_photo: '',
                              budget: '1000000',
                              logo_url: '',
                            });
                          }}
                          className="px-4 py-2 rounded-lg font-semibold transition-colors"
                          style={{ backgroundColor: '#1F2937', color: '#9CA3AF' }}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 md:gap-6">
                  {teams.map((team) => (
                    <div
                      key={team.id}
                      className="p-4 md:p-6 rounded-lg border hover:border-[#E11D48] transition-colors"
                      style={{ backgroundColor: '#111827', borderColor: '#1F2937' }}
                    >
                      {team.logo_url && (
                        <div className="mb-4 flex justify-center">
                          <Image
                            src={team.logo_url}
                            alt={`${team.name} logo`}
                            width={100}
                            height={100}
                            className="object-contain"
                            unoptimized
                          />
                        </div>
                      )}
                      <h3 className="text-xs sm:text-sm md:text-base font-semibold mb-2 whitespace-nowrap" style={{ color: '#E5E7EB' }}>{team.name}</h3>
                      <div className="flex items-center gap-2 mb-1">
                        {team.owner_photo && (() => {
                          const ownerPhotoUrl = processImageUrl(team.owner_photo);
                          if (!ownerPhotoUrl) return null;
                          const isProxyUrl = ownerPhotoUrl.startsWith('/api/proxy-image');
                          if (isProxyUrl) {
                            return (
                              <img
                                src={ownerPhotoUrl}
                                alt={team.owner_name}
                                width={24}
                                height={24}
                                className="object-cover rounded-full flex-shrink-0"
                              />
                            );
                          }
                          return (
                            <Image
                              src={ownerPhotoUrl}
                              alt={team.owner_name}
                              width={24}
                              height={24}
                              className="object-cover rounded-full flex-shrink-0"
                              unoptimized
                            />
                          );
                        })()}
                        <p className="text-sm md:text-base" style={{ color: '#9CA3AF' }}>Owner: {team.owner_name}</p>
                      </div>
                      {team.owner_phone && (
                        <p className="text-xs md:text-sm mb-1" style={{ color: '#9CA3AF' }}>
                          Owner phone: {team.owner_phone}
                        </p>
                      )}
                      <p className="text-sm md:text-base mb-4" style={{ color: '#9CA3AF' }}>Budget: ₹{team.budget.toLocaleString()}</p>
                      <div className="flex gap-2">
                        <button
                          onClick={() => {
                            setEditingTeam(team);
                            setTeamFormData({
                              name: team.name,
                              owner_name: team.owner_name,
                              owner_phone: team.owner_phone || '',
                              owner_photo: team.owner_photo || '',
                              budget: team.budget.toString(),
                              logo_url: team.logo_url || ''
                            });
                            setShowTeamForm(true);
                          }}
                          className="flex-1 px-3 py-2 md:px-4 md:py-2 rounded text-sm md:text-base font-medium transition-colors"
                          style={{ backgroundColor: '#1F2937', color: '#E5E7EB' }}
                        >
                          Edit
                        </button>
                        <button
                          onClick={() => handleDeleteTeam(team.id)}
                          className="flex-1 px-3 py-2 md:px-4 md:py-2 rounded text-sm md:text-base font-medium transition-colors"
                          style={{ backgroundColor: '#E11D48', color: '#E5E7EB' }}
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {/* Players Tab */}
        {activeTab === 'players' && (
          <div>
            <div className="mb-4 md:mb-6">
              <label className="block text-sm md:text-base font-medium mb-2" style={{ color: '#E5E7EB' }}>Select Session</label>
              <select
                value={selectedSessionForPlayers}
                onChange={(e) => {
                  setSelectedSessionForPlayers(e.target.value);
                  setPlayerSearch('');
                }}
                className="w-full md:w-80 lg:w-96 px-3 py-2 md:px-4 md:py-3 rounded-lg border text-sm md:text-base"
                style={{ backgroundColor: '#111827', borderColor: '#1F2937', color: '#E5E7EB' }}
              >
                <option value="">Select a session...</option>
                {sessions.map((session) => (
                  <option key={session.id} value={session.id}>{session.session_name}</option>
                ))}
              </select>
            </div>

            {selectedSessionForPlayers && (
              <>
                <div className="flex flex-col md:flex-row md:justify-between md:items-center gap-4 mb-6">
                  <h2 className="text-xl md:text-2xl lg:text-3xl font-bold" style={{ color: '#E5E7EB' }}>Players</h2>
                  <div className="flex flex-col sm:flex-row gap-2 w-full md:w-auto">
                    <a
                      href="/player_upload_template.csv"
                      download="player_upload_template.csv"
                      className="px-4 py-2 md:px-6 md:py-3 rounded-lg font-semibold transition-colors text-center w-full md:w-auto"
                      style={{ backgroundColor: '#1F2937', color: '#E5E7EB', border: '1px solid #1F2937' }}
                      title={`Includes ${PLAYER_CSV_RATING_COLUMNS_LABEL} (1–5). Optional sport_ratings column: pickle:4,padel:5`}
                    >
                      Download Template
                    </a>
                    <label
                      className="px-4 py-2 md:px-6 md:py-3 rounded-lg font-semibold transition-colors text-center w-full md:w-auto cursor-pointer"
                      style={{ backgroundColor: '#22C55E', color: '#E5E7EB' }}
                    >
                      {uploadingPlayers ? 'Uploading...' : 'Upload CSV'}
                      <input
                        type="file"
                        accept=".csv"
                        onChange={handleFileUpload}
                        disabled={uploadingPlayers}
                        className="hidden"
                      />
                    </label>
                    <button
                      onClick={() => {
                        setEditingPlayer(null);
                        setPlayerFormData({ name: '', photo: '', age: '', skill: '', batting_hand: '', bowling_hand: '', wing: '', flat_no: '', phone: '', category: '', played_s1: '', experience: '', active_sport: '', sport_ratings: '', player_order: '' });
                        setShowPlayerForm(true);
                      }}
                      className="px-4 py-2 md:px-6 md:py-3 rounded-lg font-semibold transition-colors w-full md:w-auto"
                      style={{ backgroundColor: '#E11D48', color: '#E5E7EB' }}
                    >
                      Add Player
                    </button>
                    {players.length > 0 && (
                      <>
                        <button
                          onClick={() => {
                            if (selectedPlayersForAssignment.length === 0) {
                              alert('Please select players first by checking the boxes next to player names');
                              return;
                            }
                            if (!selectedSessionForPlayers) {
                              alert('Please select a session first');
                              return;
                            }
                            // Use the same session for teams
                            if (!selectedSessionForTeams && selectedSessionForPlayers) {
                              setSelectedSessionForTeams(selectedSessionForPlayers);
                              loadTeams(selectedSessionForPlayers);
                            }
                            setShowAssignPlayerModal(true);
                          }}
                          className="px-4 py-2 md:px-6 md:py-3 rounded-lg font-semibold transition-colors w-full md:w-auto"
                          style={{ backgroundColor: '#10B981', color: '#E5E7EB' }}
                        >
                          Assign to Team ({selectedPlayersForAssignment.length})
                        </button>
                        <button
                          onClick={handleDeleteAllPlayers}
                          className="px-4 py-2 md:px-6 md:py-3 rounded-lg font-semibold transition-colors w-full md:w-auto"
                          style={{ backgroundColor: '#DC2626', color: '#E5E7EB' }}
                        >
                          Delete All Players
                        </button>
                      </>
                    )}
                  </div>
                </div>
                {players.length > 0 && (
                  <div className="mb-4">
                    <input
                      type="search"
                      value={playerSearch}
                      onChange={(e) => setPlayerSearch(e.target.value)}
                      placeholder="Search by name or phone number"
                      className="w-full md:w-96 px-3 py-2 rounded-lg border text-sm mb-3"
                      style={{ backgroundColor: '#111827', borderColor: '#1F2937', color: '#E5E7EB' }}
                    />
                  <div className="flex flex-wrap gap-2">
                    {(() => {
                      const approvedCount = players.filter((p) => profileApprovalsByPlayerId[p.id]).length;
                      const pendingCount = players.length - approvedCount;
                      const btn = (id: 'all' | 'approved' | 'pending', label: string, active: boolean) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setPlayerApprovalFilter(id)}
                          className="px-3 py-1.5 rounded-lg text-sm font-semibold transition-colors"
                          style={{
                            backgroundColor: active ? '#E11D48' : '#1F2937',
                            color: active ? '#FFFFFF' : '#9CA3AF',
                            border: `1px solid ${active ? '#E11D48' : '#374151'}`,
                          }}
                        >
                          {label}
                        </button>
                      );
                      return (
                        <>
                          {btn('all', `All (${players.length})`, playerApprovalFilter === 'all')}
                          {btn('approved', `Approved (${approvedCount})`, playerApprovalFilter === 'approved')}
                          {btn('pending', `Pending (${pendingCount})`, playerApprovalFilter === 'pending')}
                        </>
                      );
                    })()}
                  </div>
                  </div>
                )}

                <p className="text-xs md:text-sm mb-4" style={{ color: '#9CA3AF' }}>
                  Stats columns: <span style={{ color: '#D1D5DB' }}>matches, runs, wickets</span> (older files may use{' '}
                  <code className="text-xs" style={{ color: '#E5E7EB' }}>batting_hand, bowling_hand, wing</code>).{' '}
                  CSV template includes star ratings (1–5) for Pickle, Padel, Table tennis, Badminton, Carrom, Chess:{' '}
                  <span style={{ color: '#D1D5DB' }}>{PLAYER_CSV_RATING_COLUMNS_LABEL}</span>
                  . Upload saves them in{' '}
                  <code className="text-xs" style={{ color: '#E5E7EB' }}>sport_ratings</code> (JSON). Optional{' '}
                  <code className="text-xs" style={{ color: '#E5E7EB' }}>sport_ratings</code> column:{' '}
                  <span style={{ color: '#D1D5DB' }}>pickle:4,padel:5,table_tennis:3</span>. Legacy{' '}
                  <code className="text-xs" style={{ color: '#E5E7EB' }}>rating_pickleball</code> maps to Pickle.
                  Re-download if your file is an older template.
                </p>

                {showPlayerForm && (
                  <div className="mb-6 p-4 md:p-6 rounded-lg border" style={{ backgroundColor: '#111827', borderColor: '#1F2937' }}>
                    <h3 className="text-lg md:text-xl font-semibold mb-4 md:mb-6" style={{ color: '#E5E7EB' }}>
                      {editingPlayer ? 'Edit Player' : 'Add New Player'}
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Player Name *</label>
                        <input
                          type="text"
                          value={playerFormData.name}
                          onChange={(e) => setPlayerFormData({ ...playerFormData, name: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg border"
                          style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                          required
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Photo URL</label>
                        <input
                          type="text"
                          value={playerFormData.photo}
                          onChange={(e) => setPlayerFormData({ ...playerFormData, photo: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg border"
                          style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                          placeholder="Google Drive or direct link"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Age</label>
                        <input
                          type="number"
                          value={playerFormData.age}
                          onChange={(e) => setPlayerFormData({ ...playerFormData, age: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg border"
                          style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Skill</label>
                        <select
                          value={playerFormData.skill}
                          onChange={(e) => setPlayerFormData({ ...playerFormData, skill: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg border"
                          style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                        >
                          <option value="">Select...</option>
                          <option value="Batsman">Batsman</option>
                          <option value="Bowler">Bowler</option>
                          <option value="All Rounder">All Rounder</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Matches</label>
                        <input
                          type="text"
                          value={playerFormData.batting_hand}
                          onChange={(e) => setPlayerFormData({ ...playerFormData, batting_hand: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg border"
                          style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                          placeholder="e.g., 42"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Runs</label>
                        <input
                          type="text"
                          value={playerFormData.bowling_hand}
                          onChange={(e) => setPlayerFormData({ ...playerFormData, bowling_hand: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg border"
                          style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                          placeholder="e.g., 850"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Wickets</label>
                        <input
                          type="text"
                          value={playerFormData.wing}
                          onChange={(e) => setPlayerFormData({ ...playerFormData, wing: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg border"
                          style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                          placeholder="e.g., 12"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Flat No</label>
                        <input
                          type="text"
                          value={playerFormData.flat_no}
                          onChange={(e) => setPlayerFormData({ ...playerFormData, flat_no: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg border"
                          style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                          placeholder="e.g., 101, 202"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Phone</label>
                        <input
                          type="text"
                          value={playerFormData.phone}
                          onChange={(e) => setPlayerFormData({ ...playerFormData, phone: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg border"
                          style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                          placeholder="e.g., +91-9876543210"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Category</label>
                        <input
                          type="text"
                          value={playerFormData.category}
                          onChange={(e) => setPlayerFormData({ ...playerFormData, category: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg border"
                          style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                          placeholder="e.g., Marquee, Regular"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Played Previous Season</label>
                        <select
                          value={playerFormData.played_s1}
                          onChange={(e) => setPlayerFormData({ ...playerFormData, played_s1: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg border"
                          style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                        >
                          <option value="">Select...</option>
                          <option value="Yes">Yes</option>
                          <option value="No">No</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Experience</label>
                        <input
                          type="text"
                          value={playerFormData.experience}
                          onChange={(e) => setPlayerFormData({ ...playerFormData, experience: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg border"
                          style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Active Sport</label>
                        <input
                          type="text"
                          value={playerFormData.active_sport}
                          onChange={(e) => setPlayerFormData({ ...playerFormData, active_sport: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg border"
                          style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                        />
                      </div>
                      <div className="md:col-span-2">
                        <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Sport ratings (1–5 stars)</label>
                        <input
                          type="text"
                          value={playerFormData.sport_ratings}
                          onChange={(e) => setPlayerFormData({ ...playerFormData, sport_ratings: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg border"
                          style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                          placeholder='pickle:4,padel:5,table_tennis:3,badminton:4,carrom:2,chess:5'
                        />
                        <p className="text-xs mt-1" style={{ color: '#9CA3AF' }}>
                          Top 5 by rating show on the auction card. Use sport:rating pairs or JSON.
                        </p>
                      </div>
                      <div>
                        <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Player Order (optional)</label>
                        <input
                          type="number"
                          value={playerFormData.player_order}
                          onChange={(e) => setPlayerFormData({ ...playerFormData, player_order: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg border"
                          style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                          placeholder="Auto-assigned if empty"
                        />
                      </div>
                    </div>
                    <div className="flex gap-2 mt-4">
                      <button
                        onClick={editingPlayer ? handleUpdatePlayer : handleCreatePlayer}
                        className="px-4 py-2 rounded-lg font-semibold transition-colors"
                        style={{ backgroundColor: '#E11D48', color: '#E5E7EB' }}
                      >
                        {editingPlayer ? 'Update' : 'Create'}
                      </button>
                      <button
                        onClick={() => {
                          setShowPlayerForm(false);
                          setEditingPlayer(null);
                          setPlayerFormData({ name: '', photo: '', age: '', skill: '', batting_hand: '', bowling_hand: '', wing: '', flat_no: '', phone: '', category: '', played_s1: '', experience: '', active_sport: '', sport_ratings: '', player_order: '' });
                        }}
                        className="px-4 py-2 rounded-lg font-semibold transition-colors"
                        style={{ backgroundColor: '#1F2937', color: '#9CA3AF' }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {players
                    .filter((player) => {
                      const approved = Boolean(profileApprovalsByPlayerId[player.id]);
                      if (playerApprovalFilter === 'approved' && !approved) return false;
                      if (playerApprovalFilter === 'pending' && approved) return false;
                      const query = playerSearch.trim().toLowerCase();
                      if (!query) return true;
                      const queryDigits = query.replace(/\D/g, '');
                      const phoneDigits = (player.phone || '').replace(/\D/g, '');
                      const nameMatch = player.name.toLowerCase().includes(query);
                      const phoneMatch = queryDigits.length > 0 && phoneDigits.includes(queryDigits);
                      return nameMatch || phoneMatch;
                    })
                    .map((player) => (
                    <div
                      key={player.id}
                      className="p-4 md:p-6 rounded-lg border flex flex-col md:flex-row md:justify-between md:items-center gap-4 hover:border-[#E11D48] transition-colors"
                      style={{ backgroundColor: '#111827', borderColor: selectedPlayersForAssignment.includes(player.id) ? '#10B981' : '#1F2937' }}
                    >
                      <div className="flex items-center gap-4 flex-1">
                        <input
                          type="checkbox"
                          checked={selectedPlayersForAssignment.includes(player.id)}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedPlayersForAssignment([...selectedPlayersForAssignment, player.id]);
                            } else {
                              setSelectedPlayersForAssignment(selectedPlayersForAssignment.filter(id => id !== player.id));
                            }
                          }}
                          className="w-5 h-5 rounded border-2 cursor-pointer"
                          style={{ borderColor: '#1F2937', backgroundColor: '#111827', accentColor: '#10B981' }}
                        />
                        {(() => {
                          const photoUrl = processImageUrl(player.photo);
                          if (!photoUrl) return null;
                          const isProxyUrl = photoUrl.startsWith('/api/proxy-image');
                          if (isProxyUrl) {
                            return (
                              <img
                                src={photoUrl}
                                alt={player.name}
                                width={80}
                                height={80}
                                className="object-cover rounded-lg flex-shrink-0"
                              />
                            );
                          }
                          return (
                            <Image
                              src={photoUrl}
                              alt={player.name}
                              width={80}
                              height={80}
                              className="object-cover rounded-lg flex-shrink-0"
                              unoptimized
                            />
                          );
                        })()}
                        <div className="flex-1 min-w-0">
                          <h3 className="text-lg md:text-xl font-semibold mb-1" style={{ color: '#E5E7EB' }}>{player.name}</h3>
                          <p className="text-sm md:text-base" style={{ color: '#9CA3AF' }}>
                            {player.age && <span>Age: {player.age}</span>}
                            {player.age && player.skill && <span> | </span>}
                            {player.skill && <span>Skill: {player.skill}</span>}
                            {(player.age || player.skill) && <span> | </span>}
                            <span>Order: {player.player_order}</span>
                          </p>
                          {player.phone && (
                            <p className="text-sm md:text-base" style={{ color: '#D1D5DB' }}>
                              Phone: {player.phone}
                            </p>
                          )}
                          {profileApprovalsByPlayerId[player.id] ? (
                            <p className="text-xs mt-2 font-medium" style={{ color: '#4ADE80' }}>
                              Approved
                              {profileApprovalsByPlayerId[player.id].approver_name
                                ? ` by ${profileApprovalsByPlayerId[player.id].approver_name}`
                                : ''}{' '}
                              ·{' '}
                              {new Date(profileApprovalsByPlayerId[player.id].approved_at).toLocaleDateString(
                                undefined,
                                { dateStyle: 'medium' }
                              )}
                            </p>
                          ) : (
                            <p className="text-xs mt-2" style={{ color: '#6B7280' }}>
                              Not approved yet
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="flex gap-2 flex-shrink-0">
                        <button
                          onClick={() => {
                            setEditingPlayer(player);
                            setPlayerFormData({
                              name: player.name,
                              photo: player.photo || '',
                              age: player.age?.toString() || '',
                              skill: player.skill || '',
                              batting_hand: player.batting_hand || '',
                              bowling_hand: player.bowling_hand || '',
                              wing: player.wing || '',
                              flat_no: player.flat_no || '',
                              phone: player.phone || '',
                              category: player.category || '',
                              played_s1: player.played_s1 || '',
                              experience: player.experience || '',
                              active_sport: player.active_sport || '',
                              sport_ratings: player.sport_ratings
                                ? Object.entries(player.sport_ratings)
                                      .map(([sport, rating]) => `${sport}:${rating}`)
                                      .join(',')
                                : '',
                              player_order: player.player_order.toString()
                            });
                            setShowPlayerForm(true);
                          }}
                          className="px-4 py-2 rounded text-sm md:text-base font-medium transition-colors"
                          style={{ backgroundColor: '#1F2937', color: '#E5E7EB' }}
                        >
                          Edit
                        </button>
                        <button
                          onClick={() => handleDeletePlayer(player.id)}
                          className="px-4 py-2 rounded text-sm md:text-base font-medium transition-colors"
                          style={{ backgroundColor: '#E11D48', color: '#E5E7EB' }}
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Assign Players to Team Modal */}
                {showAssignPlayerModal && (
                  <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
                    <div className="bg-[#111827] rounded-lg border-2 border-[#1F2937] p-6 md:p-8 max-w-md w-full max-h-[90vh] overflow-y-auto">
                      <h3 className="text-xl font-semibold mb-4" style={{ color: '#E5E7EB' }}>Assign Players to Team</h3>
                      <div className="space-y-4">
                        <div>
                          <label className="block text-sm font-medium mb-2" style={{ color: '#E5E7EB' }}>Select Team *</label>
                          <select
                            value={assignTeamId}
                            onChange={(e) => setAssignTeamId(e.target.value)}
                            className="w-full px-3 py-2 rounded-lg border"
                            style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                          >
                            <option value="">Select a team...</option>
                            {teams.filter(t => t.session_id === selectedSessionForPlayers).map((team) => (
                              <option key={team.id} value={team.id}>{team.name}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-sm font-medium mb-2" style={{ color: '#E5E7EB' }}>Bid Amount (₹) *</label>
                          <input
                            type="number"
                            value={assignBidAmount}
                            onChange={(e) => setAssignBidAmount(e.target.value)}
                            className="w-full px-3 py-2 rounded-lg border"
                            style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                            placeholder="e.g., 50000"
                            min="0"
                            step="1000"
                          />
                        </div>
                        <div>
                          <p className="text-sm" style={{ color: '#9CA3AF' }}>
                            Selected: {selectedPlayersForAssignment.length} player(s)
                          </p>
                        </div>
                        <div className="flex gap-2 mt-6">
                          <button
                            onClick={handleAssignPlayersToTeam}
                            className="flex-1 px-4 py-2 rounded-lg font-semibold transition-colors"
                            style={{ backgroundColor: '#10B981', color: '#E5E7EB' }}
                          >
                            Assign
                          </button>
                          <button
                            onClick={() => {
                              setShowAssignPlayerModal(false);
                              setAssignTeamId('');
                              setAssignBidAmount('');
                            }}
                            className="flex-1 px-4 py-2 rounded-lg font-semibold transition-colors"
                            style={{ backgroundColor: '#1F2937', color: '#9CA3AF' }}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* Settings Tab */}
        {activeTab === 'settings' && (
          <div>
            <div className="mb-4 md:mb-6">
              <label className="block text-sm md:text-base font-medium mb-2" style={{ color: '#E5E7EB' }}>Select Session</label>
              <select
                value={selectedSessionForSettings}
                onChange={(e) => setSelectedSessionForSettings(e.target.value)}
                className="w-full md:w-80 lg:w-96 px-3 py-2 md:px-4 md:py-3 rounded-lg border text-sm md:text-base"
                style={{ backgroundColor: '#111827', borderColor: '#1F2937', color: '#E5E7EB' }}
              >
                <option value="">Select a session...</option>
                {sessions.map((session) => (
                  <option key={session.id} value={session.id}>{session.session_name}</option>
                ))}
              </select>
            </div>

            {selectedSessionForSettings && (
              <>
                <div
                  className="mb-6 p-4 md:p-6 rounded-lg border"
                  style={{ backgroundColor: '#111827', borderColor: '#374151' }}
                >
                  <h2 className="text-lg md:text-xl font-bold mb-2" style={{ color: '#E5E7EB' }}>
                    Timed owner auction
                  </h2>
                  <p className="text-xs md:text-sm mb-4" style={{ color: '#9CA3AF' }}>
                    One player at a time with a countdown. Team owners bid from{' '}
                    <span className="text-slate-300">/auction/owner</span> (set each team&apos;s owner phone on the
                    Teams tab). <strong>Open next lot</strong> stages the player; the auction admin starts the countdown on
                    the live <strong>/auction</strong> screen. Close lot ends the lot early. Unsold timed lots are added to
                    Skipped (same as live Skip). If the live auction is in <strong>Skipped only</strong> mode when you
                    start timed mode, <strong>Open next lot</strong> runs through that skipped list from the current
                    position.
                  </p>
                  <p className="text-sm mb-3" style={{ color: '#E5E7EB' }}>
                    Mode:{' '}
                    <strong>
                      {timedSessionMeta?.auction_mode === 'timed_owner' ? 'Timed owner' : 'Live admin (default)'}
                    </strong>
                  </p>
                  <label className="block mb-4 max-w-xs">
                    <span className="text-sm font-medium" style={{ color: '#E5E7EB' }}>
                      Lot duration (seconds)
                    </span>
                    <input
                      type="number"
                      min={30}
                      max={3600}
                      value={lotDurationInput}
                      onChange={(e) => setLotDurationInput(e.target.value)}
                      onBlur={() => void saveLotDuration(lotDurationInput)}
                      className="mt-1 w-full px-3 py-2 rounded-lg border text-sm"
                      style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                    />
                  </label>
                  {timedLotPoll && Boolean(timedLotPoll.lotOpen) && (
                    <div className="mb-4 p-3 rounded border text-sm" style={{ borderColor: '#374151', color: '#D1D5DB' }}>
                      <p>
                        Open lot:{' '}
                        <strong>{(timedLotPoll.lotPlayer as { name?: string })?.name ?? '—'}</strong>
                        {timedLotPoll.highBid != null && (
                          <>
                            {' '}
                            · High bid ₹{Number(timedLotPoll.highBid as number).toLocaleString('en-IN')}
                          </>
                        )}
                      </p>
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {timedSessionMeta?.auction_mode !== 'timed_owner' ? (
                      <button
                        type="button"
                        disabled={timedAdminBusy}
                        onClick={() =>
                          callTimedAdmin('start_mode', {
                            lotDurationSeconds: Number(lotDurationInput) || 120,
                          })
                        }
                        className="px-4 py-2 rounded-lg font-semibold text-sm disabled:opacity-50"
                        style={{ backgroundColor: '#059669', color: '#fff' }}
                      >
                        Start timed mode
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={timedAdminBusy}
                          onClick={() =>
                            callTimedAdmin('open_lot', {
                              lotDurationSeconds: Number(lotDurationInput),
                            })
                          }
                          className="px-4 py-2 rounded-lg font-semibold text-sm disabled:opacity-50"
                          style={{ backgroundColor: '#3B82F6', color: '#E5E7EB' }}
                        >
                          Open next lot
                        </button>
                        <button
                          type="button"
                          disabled={timedAdminBusy}
                          onClick={() => callTimedAdmin('close_lot')}
                          className="px-4 py-2 rounded-lg font-semibold text-sm disabled:opacity-50"
                          style={{ backgroundColor: '#E11D48', color: '#E5E7EB' }}
                        >
                          Close lot now
                        </button>
                        <button
                          type="button"
                          disabled={timedAdminBusy}
                          onClick={() =>
                            callTimedAdmin('set_duration', {
                              lotDurationSeconds: Number(lotDurationInput) || 120,
                            })
                          }
                          className="px-4 py-2 rounded-lg font-semibold text-sm disabled:opacity-50"
                          style={{ backgroundColor: '#1F2937', color: '#E5E7EB' }}
                        >
                          Save duration
                        </button>
                        <button
                          type="button"
                          disabled={timedAdminBusy}
                          onClick={() => {
                            if (!confirm('Stop timed mode and return to live admin auction?')) return;
                            callTimedAdmin('stop_mode');
                          }}
                          className="px-4 py-2 rounded-lg font-semibold text-sm disabled:opacity-50"
                          style={{ backgroundColor: '#6B7280', color: '#E5E7EB' }}
                        >
                          Stop timed mode
                        </button>
                      </>
                    )}
                  </div>
                </div>
                <h2 className="text-xl md:text-2xl lg:text-3xl font-bold mb-4 md:mb-6" style={{ color: '#E5E7EB' }}>Auction Settings</h2>
                <div className="p-4 md:p-6 rounded-lg border" style={{ backgroundColor: '#111827', borderColor: '#1F2937' }}>
                  <div className="space-y-4">
                    {/* Basic Settings */}
                    <div>
                      <h3 className="text-lg font-semibold mb-3" style={{ color: '#E5E7EB' }}>Basic Settings</h3>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Minimum Bid (₹)</label>
                          <input
                            type="number"
                            value={settingsFormData.minimum_bid}
                            onChange={(e) => setSettingsFormData({ ...settingsFormData, minimum_bid: e.target.value })}
                            className="w-full px-3 py-2 rounded-lg border"
                            style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Players Per Team</label>
                          <input
                            type="number"
                            value={settingsFormData.players_per_team}
                            onChange={(e) => setSettingsFormData({ ...settingsFormData, players_per_team: e.target.value })}
                            className="w-full px-3 py-2 rounded-lg border"
                            style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Default Bid Increment (₹)</label>
                          <input
                            type="number"
                            value={settingsFormData.default_bid_increment}
                            onChange={(e) => setSettingsFormData({ ...settingsFormData, default_bid_increment: e.target.value })}
                            className="w-full px-3 py-2 rounded-lg border"
                            style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                            placeholder="Used below first threshold"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Bid Increment Tiers */}
                    <div>
                      <h3 className="text-lg font-semibold mb-3" style={{ color: '#E5E7EB' }}>Dynamic Bid Increments</h3>
                      <p className="text-xs mb-4" style={{ color: '#9CA3AF' }}>
                        Configure bid increments based on bid amount thresholds. The system will use the highest threshold that the current bid exceeds.
                      </p>
                      <div className="space-y-4">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-3 rounded border" style={{ backgroundColor: '#1F2937', borderColor: '#1F2937' }}>
                          <div>
                            <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Tier 1: Threshold (₹)</label>
                            <input
                              type="number"
                              value={settingsFormData.bid_increment_1_threshold}
                              onChange={(e) => setSettingsFormData({ ...settingsFormData, bid_increment_1_threshold: e.target.value })}
                              className="w-full px-3 py-2 rounded-lg border"
                              style={{ backgroundColor: '#111827', borderColor: '#1F2937', color: '#E5E7EB' }}
                              placeholder="100000"
                            />
                          </div>
                          <div>
                            <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Tier 1: Increment Amount (₹)</label>
                            <input
                              type="number"
                              value={settingsFormData.bid_increment_1_amount}
                              onChange={(e) => setSettingsFormData({ ...settingsFormData, bid_increment_1_amount: e.target.value })}
                              className="w-full px-3 py-2 rounded-lg border"
                              style={{ backgroundColor: '#111827', borderColor: '#1F2937', color: '#E5E7EB' }}
                              placeholder="10000"
                            />
                          </div>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-3 rounded border" style={{ backgroundColor: '#1F2937', borderColor: '#1F2937' }}>
                          <div>
                            <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Tier 2: Threshold (₹)</label>
                            <input
                              type="number"
                              value={settingsFormData.bid_increment_2_threshold}
                              onChange={(e) => setSettingsFormData({ ...settingsFormData, bid_increment_2_threshold: e.target.value })}
                              className="w-full px-3 py-2 rounded-lg border"
                              style={{ backgroundColor: '#111827', borderColor: '#1F2937', color: '#E5E7EB' }}
                              placeholder="200000"
                            />
                          </div>
                          <div>
                            <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Tier 2: Increment Amount (₹)</label>
                            <input
                              type="number"
                              value={settingsFormData.bid_increment_2_amount}
                              onChange={(e) => setSettingsFormData({ ...settingsFormData, bid_increment_2_amount: e.target.value })}
                              className="w-full px-3 py-2 rounded-lg border"
                              style={{ backgroundColor: '#111827', borderColor: '#1F2937', color: '#E5E7EB' }}
                              placeholder="20000"
                            />
                          </div>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-3 rounded border" style={{ backgroundColor: '#1F2937', borderColor: '#1F2937' }}>
                          <div>
                            <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Tier 3: Threshold (₹)</label>
                            <input
                              type="number"
                              value={settingsFormData.bid_increment_3_threshold}
                              onChange={(e) => setSettingsFormData({ ...settingsFormData, bid_increment_3_threshold: e.target.value })}
                              className="w-full px-3 py-2 rounded-lg border"
                              style={{ backgroundColor: '#111827', borderColor: '#1F2937', color: '#E5E7EB' }}
                              placeholder="400000"
                            />
                          </div>
                          <div>
                            <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Tier 3: Increment Amount (₹)</label>
                            <input
                              type="number"
                              value={settingsFormData.bid_increment_3_amount}
                              onChange={(e) => setSettingsFormData({ ...settingsFormData, bid_increment_3_amount: e.target.value })}
                              className="w-full px-3 py-2 rounded-lg border"
                              style={{ backgroundColor: '#111827', borderColor: '#1F2937', color: '#E5E7EB' }}
                              placeholder="30000"
                            />
                          </div>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-3 rounded border" style={{ backgroundColor: '#1F2937', borderColor: '#1F2937' }}>
                          <div>
                            <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Tier 4: Threshold (₹)</label>
                            <input
                              type="number"
                              value={settingsFormData.bid_increment_4_threshold}
                              onChange={(e) => setSettingsFormData({ ...settingsFormData, bid_increment_4_threshold: e.target.value })}
                              className="w-full px-3 py-2 rounded-lg border"
                              style={{ backgroundColor: '#111827', borderColor: '#1F2937', color: '#E5E7EB' }}
                              placeholder="700000"
                            />
                          </div>
                          <div>
                            <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Tier 4: Increment Amount (₹)</label>
                            <input
                              type="number"
                              value={settingsFormData.bid_increment_4_amount}
                              onChange={(e) => setSettingsFormData({ ...settingsFormData, bid_increment_4_amount: e.target.value })}
                              className="w-full px-3 py-2 rounded-lg border"
                              style={{ backgroundColor: '#111827', borderColor: '#1F2937', color: '#E5E7EB' }}
                              placeholder="50000"
                            />
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Category Color Mapping */}
                    <div>
                      <h3 className="text-lg font-semibold mb-3" style={{ color: '#E5E7EB' }}>Category Color Mapping</h3>
                      <p className="text-xs mb-4" style={{ color: '#9CA3AF' }}>
                        Map player categories to colors. These colors will be used to display categories in the auction interface.
                      </p>
                      <div className="space-y-3">
                        {categoryColorMappings.map((mapping, index) => (
                          <div key={index} className="flex items-center gap-3 p-3 rounded border" style={{ backgroundColor: '#1F2937', borderColor: '#1F2937' }}>
                            <input
                              type="text"
                              value={mapping.category}
                              onChange={(e) => {
                                const newMappings = [...categoryColorMappings];
                                newMappings[index].category = e.target.value;
                                setCategoryColorMappings(newMappings);
                              }}
                              className="flex-1 px-3 py-2 rounded-lg border"
                              style={{ backgroundColor: '#111827', borderColor: '#1F2937', color: '#E5E7EB' }}
                              placeholder="Category (e.g., A+, A, B)"
                            />
                            <input
                              type="color"
                              value={mapping.color}
                              onChange={(e) => {
                                const newMappings = [...categoryColorMappings];
                                newMappings[index].color = e.target.value;
                                setCategoryColorMappings(newMappings);
                              }}
                              className="w-16 h-10 rounded border cursor-pointer"
                              style={{ borderColor: '#1F2937' }}
                            />
                            <input
                              type="text"
                              value={mapping.color}
                              onChange={(e) => {
                                const newMappings = [...categoryColorMappings];
                                newMappings[index].color = e.target.value;
                                setCategoryColorMappings(newMappings);
                              }}
                              className="w-24 px-3 py-2 rounded-lg border text-sm"
                              style={{ backgroundColor: '#111827', borderColor: '#1F2937', color: '#E5E7EB' }}
                              placeholder="#000000"
                            />
                            <button
                              onClick={() => {
                                const newMappings = categoryColorMappings.filter((_, i) => i !== index);
                                setCategoryColorMappings(newMappings);
                              }}
                              className="px-3 py-2 rounded-lg font-medium transition-colors"
                              style={{ backgroundColor: '#DC2626', color: '#E5E7EB' }}
                            >
                              Remove
                            </button>
                          </div>
                        ))}
                        <button
                          onClick={() => {
                            setCategoryColorMappings([...categoryColorMappings, { category: '', color: '#000000' }]);
                          }}
                          className="w-full px-4 py-2 rounded-lg font-semibold transition-colors border-2 border-dashed"
                          style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                        >
                          Add Category Color Mapping
                        </button>
                      </div>
                    </div>

                    {/* Category Minimum Bids */}
                    <div>
                      <h3 className="text-lg font-semibold mb-3" style={{ color: '#E5E7EB' }}>Category Minimum Bids</h3>
                      <p className="text-xs mb-4" style={{ color: '#9CA3AF' }}>
                        Set minimum bid amount for each category. If not set, the default minimum bid will be used.
                      </p>
                      <div className="space-y-3">
                        {categoryMinimumBids.map((mapping, index) => (
                          <div key={index} className="flex items-center gap-3 p-3 rounded border" style={{ backgroundColor: '#1F2937', borderColor: '#1F2937' }}>
                            <input
                              type="text"
                              value={mapping.category}
                              onChange={(e) => {
                                const newMappings = [...categoryMinimumBids];
                                newMappings[index].category = e.target.value;
                                setCategoryMinimumBids(newMappings);
                              }}
                              className="flex-1 px-3 py-2 rounded-lg border"
                              style={{ backgroundColor: '#111827', borderColor: '#1F2937', color: '#E5E7EB' }}
                              placeholder="Category (e.g., ICON, A+, A, B)"
                            />
                            <input
                              type="number"
                              value={mapping.minimumBid}
                              onChange={(e) => {
                                const newMappings = [...categoryMinimumBids];
                                newMappings[index].minimumBid = e.target.value;
                                setCategoryMinimumBids(newMappings);
                              }}
                              className="w-32 px-3 py-2 rounded-lg border"
                              style={{ backgroundColor: '#111827', borderColor: '#1F2937', color: '#E5E7EB' }}
                              placeholder="Minimum bid (₹)"
                              min="0"
                              step="1000"
                            />
                            <button
                              onClick={() => {
                                const newMappings = categoryMinimumBids.filter((_, i) => i !== index);
                                setCategoryMinimumBids(newMappings);
                              }}
                              className="px-3 py-2 rounded-lg font-medium transition-colors"
                              style={{ backgroundColor: '#DC2626', color: '#E5E7EB' }}
                            >
                              Remove
                            </button>
                          </div>
                        ))}
                        <button
                          onClick={() => {
                            setCategoryMinimumBids([...categoryMinimumBids, { category: '', minimumBid: '' }]);
                          }}
                          className="w-full px-4 py-2 rounded-lg font-semibold transition-colors border-2 border-dashed"
                          style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                        >
                          Add Category Minimum Bid
                        </button>
                      </div>
                    </div>

                    {/* Category Limits */}
                    <div>
                      <h3 className="text-lg font-semibold mb-3" style={{ color: '#E5E7EB' }}>Category Player Limits</h3>
                      <p className="text-xs mb-4" style={{ color: '#9CA3AF' }}>
                        Set maximum number of players per category for each team. Leave blank to allow unlimited players of that category.
                      </p>
                      <div className="space-y-3">
                        {categoryLimits.map((limit, index) => (
                          <div key={index} className="flex items-center gap-3 p-3 rounded border" style={{ backgroundColor: '#1F2937', borderColor: '#1F2937' }}>
                            <input
                              type="text"
                              value={limit.category}
                              onChange={(e) => {
                                const newLimits = [...categoryLimits];
                                newLimits[index].category = e.target.value;
                                setCategoryLimits(newLimits);
                              }}
                              className="flex-1 px-3 py-2 rounded-lg border"
                              style={{ backgroundColor: '#111827', borderColor: '#1F2937', color: '#E5E7EB' }}
                              placeholder="Category (e.g., A+, A, B)"
                            />
                            <input
                              type="number"
                              value={limit.limit}
                              onChange={(e) => {
                                const newLimits = [...categoryLimits];
                                newLimits[index].limit = e.target.value;
                                setCategoryLimits(newLimits);
                              }}
                              className="w-32 px-3 py-2 rounded-lg border"
                              style={{ backgroundColor: '#111827', borderColor: '#1F2937', color: '#E5E7EB' }}
                              placeholder="Max players (leave blank for unlimited)"
                              min="1"
                            />
                            <button
                              onClick={() => {
                                const newLimits = categoryLimits.filter((_, i) => i !== index);
                                setCategoryLimits(newLimits);
                              }}
                              className="px-3 py-2 rounded-lg font-medium transition-colors"
                              style={{ backgroundColor: '#DC2626', color: '#E5E7EB' }}
                            >
                              Remove
                            </button>
                          </div>
                        ))}
                        <button
                          onClick={() => {
                            setCategoryLimits([...categoryLimits, { category: '', limit: '' }]);
                          }}
                          className="w-full px-4 py-2 rounded-lg font-semibold transition-colors border-2 border-dashed"
                          style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                        >
                          Add Category Limit
                        </button>
                      </div>
                    </div>

                    {/* Team Configuration Settings */}
                    <div>
                      <h3 className="text-lg font-semibold mb-3" style={{ color: '#E5E7EB' }}>Team Configuration</h3>
                      <div className="space-y-4">
                        <div>
                          <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Default Team Budget (₹)</label>
                          <p className="text-xs mb-2" style={{ color: '#9CA3AF' }}>
                            Set a default budget for all teams. Use the button below to apply this budget to all existing teams.
                          </p>
                          <div className="flex gap-2">
                            <input
                              type="number"
                              value={settingsFormData.default_team_budget}
                              onChange={(e) => setSettingsFormData({ ...settingsFormData, default_team_budget: e.target.value })}
                              className="flex-1 px-3 py-2 rounded-lg border"
                              style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                              placeholder="e.g., 17000000"
                            />
                            <button
                              onClick={async () => {
                                if (!selectedSessionForSettings) {
                                  alert('Please select a session first');
                                  return;
                                }
                                if (!settingsFormData.default_team_budget || parseFloat(settingsFormData.default_team_budget) <= 0) {
                                  alert('Please enter a valid budget amount');
                                  return;
                                }
                                if (!confirm(`Are you sure you want to set all teams' budget to ₹${parseFloat(settingsFormData.default_team_budget).toLocaleString()}?`)) {
                                  return;
                                }
                                try {
                                  const budget = parseFloat(settingsFormData.default_team_budget);
                                  const { error } = await supabase
                                    .from('auction_teams')
                                    .update({ budget })
                                    .eq('session_id', selectedSessionForSettings);
                                  if (error) throw error;
                                  alert(`All teams' budgets have been set to ₹${budget.toLocaleString()}`);
                                  if (selectedSessionForTeams === selectedSessionForSettings) {
                                    loadTeams(selectedSessionForTeams);
                                  }
                                } catch (error: any) {
                                  console.error('Error updating team budgets:', error);
                                  alert(`Error updating team budgets: ${error.message}`);
                                }
                              }}
                              className="px-4 py-2 rounded-lg font-semibold transition-colors whitespace-nowrap"
                              style={{ backgroundColor: '#3B82F6', color: '#E5E7EB' }}
                            >
                              Apply to All Teams
                            </button>
                          </div>
                        </div>
                        <div>
                          <label className="block text-sm font-medium mb-1" style={{ color: '#E5E7EB' }}>Allow Multiple Player Assignment</label>
                          <p className="text-xs mb-2" style={{ color: '#9CA3AF' }}>
                            When enabled, multiple players can be assigned to a team at once (for bulk operations).
                          </p>
                          <label className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={settingsFormData.allow_multiple_player_assignment}
                              onChange={(e) => setSettingsFormData({ ...settingsFormData, allow_multiple_player_assignment: e.target.checked })}
                              className="w-5 h-5 rounded border"
                              style={{ backgroundColor: '#1F2937', borderColor: '#1F2937' }}
                            />
                            <span style={{ color: '#E5E7EB' }}>Enable multiple player assignment</span>
                          </label>
                        </div>
                      </div>
                    </div>

                    <div className="flex gap-2 pt-4">
                      <button
                        onClick={handleSaveSettings}
                        className="px-4 py-2 rounded-lg font-semibold transition-colors"
                        style={{ backgroundColor: '#E11D48', color: '#E5E7EB' }}
                      >
                        {settings ? 'Update Settings' : 'Create Settings'}
                      </button>
                      <button
                        onClick={() => {
                          if (!selectedSessionForSettings) {
                            alert('Please select a session first');
                            return;
                          }
                          setShowResetAuctionModal(true);
                        }}
                        className="px-4 py-2 rounded-lg font-semibold transition-colors"
                        style={{ backgroundColor: '#DC2626', color: '#E5E7EB' }}
                      >
                        Reset Auction
                      </button>
                    </div>
                  </div>
                </div>

                {/* Reset Auction Modal */}
                {showResetAuctionModal && (
                  <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
                    <div className="bg-[#111827] rounded-lg border-2 border-[#1F2937] p-6 md:p-8 max-w-md w-full">
                      <h3 className="text-xl font-semibold mb-4" style={{ color: '#E5E7EB' }}>Reset Auction</h3>
                      <div className="space-y-4">
                        <div>
                          <p className="text-sm mb-4" style={{ color: '#9CA3AF' }}>
                            This will delete all bought players, skipped players, and reset the auction to the beginning. All teams' budgets will be set to the amount you specify below.
                          </p>
                          <label className="block text-sm font-medium mb-2" style={{ color: '#E5E7EB' }}>Starting Balance for All Teams (₹) *</label>
                          <input
                            type="number"
                            value={resetStartingBalance}
                            onChange={(e) => setResetStartingBalance(e.target.value)}
                            className="w-full px-3 py-2 rounded-lg border"
                            style={{ backgroundColor: '#1F2937', borderColor: '#1F2937', color: '#E5E7EB' }}
                            placeholder="e.g., 17000000"
                            min="0"
                            step="1000"
                          />
                        </div>
                        <div className="flex gap-2 mt-6">
                          <button
                            onClick={handleResetAuction}
                            className="flex-1 px-4 py-2 rounded-lg font-semibold transition-colors"
                            style={{ backgroundColor: '#DC2626', color: '#E5E7EB' }}
                          >
                            Reset Auction
                          </button>
                          <button
                            onClick={() => {
                              setShowResetAuctionModal(false);
                              setResetStartingBalance('');
                            }}
                            className="flex-1 px-4 py-2 rounded-lg font-semibold transition-colors"
                            style={{ backgroundColor: '#1F2937', color: '#9CA3AF' }}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

