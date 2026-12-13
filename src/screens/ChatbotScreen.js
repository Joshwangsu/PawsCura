import React, { useState, useRef, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Keyboard,
  Image,
  Modal,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { Colors, Spacing, BorderRadius, Shadows } from '../theme/colors';
import { chatWithVet } from '../services/gemini';
import { ERROR_TYPES, GeminiRequestError, checkInternetConnectivity, classifyException, getErrorMessage } from '../utils/network';
import { useAuth } from '../context/AuthContext';
import { useSubscription } from '../context/SubscriptionContext';
import { doc, setDoc, getDoc, collection, query, orderBy, onSnapshot, addDoc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db } from '../services/firebaseConfig';

export default function ChatbotScreen({ route, navigation }) {
  const insets = useSafeAreaInsets();
  const { initialContext, scanRecordId } = route.params || {};
  const { user } = useAuth();
  const { isPremium } = useSubscription();

  const [activeTab, setActiveTab] = useState((initialContext || scanRecordId) ? 'chat' : 'history');
  const [historyFilter, setHistoryFilter] = useState('active');
  const [sessions, setSessions] = useState([]);
  const [activeSessionId, setActiveSessionId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [inputText, setInputText] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [headerOffset, setHeaderOffset] = useState(110);
  const flatListRef = useRef(null);
  const messagesRef = useRef([]);
  const contextSessionIdRef = useRef(null);
  const activeSessionIdRef = useRef(null);
  const creatingSessionRef = useRef(false);
  const greetingInitSetRef = useRef(new Set());

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const selectActiveSession = (id) => {
    activeSessionIdRef.current = id;
    setActiveSessionId(id);
  };

  const userMessageCount = messages.filter((m) => m.role === 'user').length;
  const activeSessions = sessions.filter((s) => !s.archived);
  const archivedSessions = sessions.filter((s) => Boolean(s.archived));
  const displayedSessions = historyFilter === 'archived' ? archivedSessions : activeSessions;

  const toggleArchiveSession = async (sessId, shouldArchive) => {
    if (!user) return;
    try {
      await updateDoc(doc(db, 'chats', user.uid, 'userSessions', sessId), {
        archived: shouldArchive,
        archivedAt: shouldArchive ? serverTimestamp() : null,
      });
      if (shouldArchive && activeSessionIdRef.current === sessId) {
        const remaining = sessions.filter((s) => !s.archived && s.id !== sessId);
        if (remaining.length > 0) selectActiveSession(remaining[0].id);
      }
    } catch (err) {
      console.error('Error updating archive status:', err);
    }
  };

  const formatSessionTitle = (ctx, fallbackName) => {
    if (ctx && ctx.suspectedCondition) {
      const pet = ctx.matchedPetName || ctx.petName || 'Pet';
      return `${pet} - ${ctx.suspectedCondition}`;
    }
    return fallbackName || 'Pet - Health Consultation';
  };

  useEffect(() => {
    if (!user) return;

    const initialTitle = formatSessionTitle(initialContext, 'Pet - General Care');

    const sessionsQuery = query(collection(db, 'chats', user.uid, 'userSessions'), orderBy('updatedAt', 'desc'));
    const unsubSessions = onSnapshot(sessionsQuery, (snapshot) => {
      let loadedSessions = [];
      snapshot.forEach((d) => {
        loadedSessions.push({ id: d.id, ...d.data() });
      });

      if (loadedSessions.length === 0) {
        if (!creatingSessionRef.current) {
          createNewSession(initialTitle, scanRecordId);
        }
      } else {
        setSessions(loadedSessions);
        if (!activeSessionIdRef.current) {
          if (scanRecordId) {
            const linkedSess = loadedSessions.find(
              (s) => s.scanRecordId === scanRecordId || s.assessmentRecordId === scanRecordId
            );
            if (linkedSess) {
              contextSessionIdRef.current = linkedSess.id;
              selectActiveSession(linkedSess.id);
            } else if (!creatingSessionRef.current) {
              createNewSession(initialTitle, scanRecordId);
            }
            return;
          }

          const nonArchived = loadedSessions.filter((s) => !s.archived);
          const fallbackSess = nonArchived[0] || loadedSessions[0];

          if (initialContext && initialContext.suspectedCondition) {
            selectActiveSession(fallbackSess.id);
            return;
          }

          selectActiveSession(fallbackSess.id);
        }
      }
    });

    return () => unsubSessions();
  }, [user, initialContext, scanRecordId]);

  useEffect(() => {
    if (!user || !activeSessionId) return;

    const messagesQuery = query(collection(db, 'chats', user.uid, 'userSessions', activeSessionId, 'messages'), orderBy('timestamp', 'asc'));
    const unsubMessages = onSnapshot(messagesQuery, (snapshot) => {
      let loaded = [];
      snapshot.forEach((d) => {
        loaded.push({ id: d.id, ...d.data() });
      });

      if (loaded.length === 0) {
        if (greetingInitSetRef.current.has(activeSessionId)) return;
        greetingInitSetRef.current.add(activeSessionId);
        const ctx = activeSessionId === contextSessionIdRef.current ? initialContext : null;
        const pet = (ctx && (ctx.matchedPetName || ctx.petName)) || 'your pet';
        const condition = ctx ? ctx.suspectedCondition : '';
        const observations = ctx ? ctx.analysis : '';

        const greeting = ctx && condition
          ? `Hello! I have loaded the AI assessment for **${pet}** regarding **${condition}**.\n\nObservations: ${observations}\n\nHow can I help answer questions or guide care for ${pet}?`
          : 'Hello! I am your AI Virtual Vet Assistant. How can I assist you with your pet today?';

        const defaultMsg = {
          chatsId: activeSessionId,
          role: 'assistant',
          text: greeting,
          timestamp: serverTimestamp(),
        };
        setDoc(
          doc(db, 'chats', user.uid, 'userSessions', activeSessionId, 'messages', 'greeting'),
          defaultMsg
        ).catch((e) => console.warn('Could not save chat greeting:', e?.message));
      } else {
        messagesRef.current = loaded;
        setMessages(loaded);
      }
    });

    return () => unsubMessages();
  }, [user, activeSessionId, initialContext]);

  useEffect(() => {
    setTimeout(() => {
      flatListRef.current?.scrollToEnd({ animated: true });
    }, 100);
  }, [messages, isTyping]);

  const createNewSession = async (customTitle, linkedScanRecordId) => {
    if (!user || creatingSessionRef.current) return;
    creatingSessionRef.current = true;
    const sessId = `sess_${Date.now()}`;
    const newTitle = customTitle || `Pet - Consultation #${sessions.length + 1}`;
    const dateStr = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

    const newSess = {
      id: sessId,
      chatsId: sessId,
      userId: user.uid,
      title: newTitle,
      date: dateStr,
      archived: false,
      updatedAt: serverTimestamp(),
      assessmentRecordId: linkedScanRecordId || null,
      ...(linkedScanRecordId ? { scanRecordId: linkedScanRecordId } : {}),
    };

    try {
      if (customTitle || linkedScanRecordId) contextSessionIdRef.current = sessId;
      selectActiveSession(sessId);
      setHistoryFilter('active');
      setActiveTab('chat');
      await setDoc(doc(db, 'chats', user.uid, 'userSessions', sessId), newSess);

      if (linkedScanRecordId) {
        try {
          await updateDoc(doc(db, 'healthRecords', linkedScanRecordId), {
            chatSessionId: sessId,
          });
        } catch (linkErr) {
          console.warn('Could not write chatSessionId back to health record:', linkErr);
        }
      }
    } catch (err) {
      console.error('Error creating chat session:', err);
    } finally {
      creatingSessionRef.current = false;
    }
  };

  const handleSend = async () => {
    if (!inputText.trim() || !user || !activeSessionId || isTyping) return;
    const latestMsgs = messagesRef.current || messages;
    const currentUserCount = latestMsgs.filter((m) => m.role === 'user').length;
    if (!isPremium && currentUserCount >= 5) {
      navigation.navigate('Paywall');
      return;
    }

    const userText = inputText.trim();
    setInputText('');
    Keyboard.dismiss();
    setIsTyping(true);

    try {
      const messagesRefCol = collection(db, 'chats', user.uid, 'userSessions', activeSessionId, 'messages');
      await addDoc(messagesRefCol, {
        chatsId: activeSessionId,
        role: 'user',
        text: userText,
        timestamp: serverTimestamp(),
      });

      const userMsgs = latestMsgs.filter((m) => m.role === 'user');
      if (userMsgs.length === 0 && (!currentSession || currentSession?.title?.includes('Consultation #'))) {
        const snippet = userText.length > 20 ? `${userText.substring(0, 20)}...` : userText;
        const autoTitle = `Pet - ${snippet}`;
        await setDoc(doc(db, 'chats', user.uid, 'userSessions', activeSessionId), {
          title: autoTitle,
          updatedAt: serverTimestamp(),
        }, { merge: true });
      } else {
        await setDoc(doc(db, 'chats', user.uid, 'userSessions', activeSessionId), {
          updatedAt: serverTimestamp(),
        }, { merge: true });
      }

      const history = latestMsgs
        .filter((m) => !m.isError)
        .slice(-20)
        .map((m) => ({ role: m.role, text: m.text }));
      history.push({ role: 'user', text: userText });
      const activeScanCtx = activeSessionId === contextSessionIdRef.current ? initialContext : null;
      const aiResponseText = await chatWithVet(history, { scanContext: activeScanCtx });

      await addDoc(messagesRefCol, {
        chatsId: activeSessionId,
        role: 'assistant',
        text: aiResponseText,
        timestamp: serverTimestamp(),
      });
    } catch (error) {
      console.error('Failed to send message:', error);
      try {
        let classified = error;
        if (!(error instanceof GeminiRequestError)) {
          const isOnline = await checkInternetConnectivity(2000).catch(() => null);
          classified = classifyException(error, { isOnline });
        }
        const errMsg = getErrorMessage(classified.code || ERROR_TYPES.UNKNOWN_ERROR, 'chatbot');
        const messagesRef = collection(db, 'chats', user.uid, 'userSessions', activeSessionId, 'messages');
        await addDoc(messagesRef, {
          chatsId: activeSessionId,
          role: 'assistant',
          isError: true,
          errorCode: classified.code || ERROR_TYPES.UNKNOWN_ERROR,
          text: errMsg,
          timestamp: serverTimestamp(),
        });
      } catch (innerErr) {
        console.error('Fallback error message failed:', innerErr);
      }
    } finally {
      setIsTyping(false);
    }
  };

  const currentSession = sessions.find((s) => s.id === activeSessionId);

  const renderMessage = ({ item }) => {
    const isUser = item.role === 'user';
    return (
      <View style={[styles.messageBubble, isUser ? styles.userBubble : styles.aiBubble]}>
        {!isUser && (
          <View style={styles.aiAvatar}>
            <Image source={require('../../assets/chatbot-head.png')} style={styles.chatheadImg} />
          </View>
        )}
        <View style={[styles.messageContent, isUser ? styles.userContent : styles.aiContent]}>
          <Text style={[styles.messageText, isUser ? styles.userText : styles.aiText]}>
            {item.text}
          </Text>
        </View>
      </View>
    );
  };

  return (
    <View style={styles.safe}>
      <LinearGradient
        colors={[Colors.primary, Colors.primaryLight]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.header}
        onLayout={(e) => {
          const h = e.nativeEvent.layout.height;
          if (h > 0) setHeaderOffset(h + 16);
        }}
      >
        <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
          <Ionicons name="chevron-back" size={28} color="#fff" />
        </TouchableOpacity>

        <View style={styles.headerTitleContainer}>
          <View style={styles.headerAvatarWrap}>
            <View style={styles.headerAvatar}>
              <Image source={require('../../assets/chatbot-head.png')} style={styles.chatheadImg} />
            </View>
            <View style={styles.onlineBadge} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.headerTitle}>Chatbot</Text>
            <Text style={styles.headerSub} numberOfLines={1}>
              {currentSession ? currentSession.title : 'Active Consultation'}
            </Text>
          </View>
        </View>

        <View style={styles.headerActions}>
          <TouchableOpacity
            style={styles.headerIconBtn}
            onPress={() => createNewSession()}
            activeOpacity={0.8}
          >
            <Ionicons name="add" size={22} color="#fff" />
          </TouchableOpacity>
        </View>
      </LinearGradient>

      <View style={styles.tabSegmentContainer}>
        <TouchableOpacity
          style={[styles.tabSegmentBtn, activeTab === 'chat' && styles.tabSegmentBtnActive]}
          onPress={() => setActiveTab('chat')}
          activeOpacity={0.8}
        >
          <Ionicons
            name="chatbubbles"
            size={16}
            color={activeTab === 'chat' ? Colors.primary : Colors.textMuted}
          />
          <Text style={[styles.tabSegmentText, activeTab === 'chat' && styles.tabSegmentTextActive]}>
            Active Chat
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabSegmentBtn, activeTab === 'history' && styles.tabSegmentBtnActive]}
          onPress={() => setActiveTab('history')}
          activeOpacity={0.8}
        >
          <Ionicons
            name="time"
            size={16}
            color={activeTab === 'history' ? Colors.primary : Colors.textMuted}
          />
          <Text style={[styles.tabSegmentText, activeTab === 'history' && styles.tabSegmentTextActive]}>
            History ({activeSessions.length})
          </Text>
        </TouchableOpacity>
      </View>

      {activeTab === 'chat' ? (
        <KeyboardAvoidingView
          style={styles.container}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          keyboardVerticalOffset={Platform.OS === 'ios' ? headerOffset : 0}
        >
          {currentSession?.archived && (
            <View style={styles.archivedBanner}>
              <View style={styles.archivedBannerLeft}>
                <Ionicons name="archive-outline" size={16} color={Colors.primary} />
                <Text style={styles.archivedBannerText}>This conversation is archived</Text>
              </View>
              <TouchableOpacity
                style={styles.archivedRestoreBtn}
                onPress={() => toggleArchiveSession(currentSession.id, false)}
                activeOpacity={0.8}
              >
                <Text style={styles.archivedRestoreBtnText}>Restore</Text>
              </TouchableOpacity>
            </View>
          )}

          <FlatList
            ref={flatListRef}
            data={messages}
            keyExtractor={(item) => item.id}
            renderItem={renderMessage}
            contentContainerStyle={styles.chatList}
            showsVerticalScrollIndicator={false}
          />

          {isTyping && (
            <View style={styles.typingIndicator}>
              <Text style={styles.typingText}>AI is typing...</Text>
            </View>
          )}

          {!isPremium && userMessageCount >= 5 ? (
            <View style={styles.chatLimitBanner}>
              <Ionicons name="warning" size={24} color={Colors.warning} />
              <Text style={styles.chatLimitText}>You've reached your free message limit for this session.</Text>
              <TouchableOpacity
                style={styles.chatLimitBtn}
                onPress={() => navigation.navigate('Paywall')}
              >
                <Text style={styles.chatLimitBtnText}>Upgrade to Premium</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={[styles.inputContainer, { paddingBottom: Math.max(insets.bottom + 4, 12) }]}>
              <TextInput
                style={styles.input}
                placeholder="Ask about your pet..."
                placeholderTextColor={Colors.textMuted}
                value={inputText}
                onChangeText={setInputText}
                multiline
                maxLength={500}
              />
              <TouchableOpacity
                style={[styles.sendBtn, !inputText.trim() && styles.sendBtnDisabled]}
                onPress={handleSend}
                disabled={!inputText.trim() || isTyping}
              >
                <Ionicons name="send" size={20} color="#fff" />
              </TouchableOpacity>
            </View>
          )}
        </KeyboardAvoidingView>
      ) : (
        <View style={styles.historyTabContainer}>
          <TouchableOpacity
            style={styles.historyNewChatCard}
            onPress={() => createNewSession()}
            activeOpacity={0.85}
          >
            <LinearGradient
              colors={[Colors.primary, Colors.primaryLight]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={styles.historyNewChatGradient}
            >
              <View style={styles.historyNewChatIcon}>
                <Image
                  source={require('../../assets/chatbot.png')}
                  style={styles.historyNewChatMascot}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.historyNewChatTitle}>Start New Consultation</Text>
                <Text style={styles.historyNewChatSub}>Ask questions about a new symptom or pet</Text>
              </View>
              <Ionicons name="add-circle" size={26} color="#fff" />
            </LinearGradient>
          </TouchableOpacity>

          <View style={styles.historyFilterRow}>
            <TouchableOpacity
              style={[styles.historyFilterChip, historyFilter === 'active' && styles.historyFilterChipActive]}
              onPress={() => setHistoryFilter('active')}
              activeOpacity={0.8}
            >
              <Text style={[styles.historyFilterChipText, historyFilter === 'active' && styles.historyFilterChipTextActive]}>
                Active ({activeSessions.length})
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.historyFilterChip, historyFilter === 'archived' && styles.historyFilterChipActive]}
              onPress={() => setHistoryFilter('archived')}
              activeOpacity={0.8}
            >
              <Text style={[styles.historyFilterChipText, historyFilter === 'archived' && styles.historyFilterChipTextActive]}>
                Archived ({archivedSessions.length})
              </Text>
            </TouchableOpacity>
          </View>

          <FlatList
            data={displayedSessions}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.historyListContent}
            showsVerticalScrollIndicator={false}
            ListEmptyComponent={
              <View style={styles.historyEmptyBox}>
                <Ionicons
                  name={historyFilter === 'archived' ? 'archive-outline' : 'chatbubbles-outline'}
                  size={28}
                  color={Colors.textMuted}
                />
                <Text style={styles.historyEmptyText}>
                  {historyFilter === 'archived'
                    ? 'No archived conversations yet.'
                    : 'No active conversations. Start a new consultation above.'}
                </Text>
              </View>
            }
            renderItem={({ item }) => {
              const isActive = item.id === activeSessionId;
              const isArchived = Boolean(item.archived);
              return (
                <TouchableOpacity
                  style={[styles.historyCard, isActive && styles.historyCardActive]}
                  onPress={() => {
                    selectActiveSession(item.id);
                    setActiveTab('chat');
                  }}
                  activeOpacity={0.85}
                >
                  <View style={[styles.historyCardIcon, isActive && styles.historyCardIconActive]}>
                    <Ionicons
                      name={isArchived ? 'archive' : 'chatbubble-ellipses'}
                      size={20}
                      color={isActive ? '#fff' : Colors.primary}
                    />
                  </View>

                  <View style={{ flex: 1 }}>
                    <View style={styles.historyCardHeaderRow}>
                      <Text style={[styles.historyCardTitle, isActive && styles.historyCardTitleActive]} numberOfLines={1}>
                        {item.title}
                      </Text>
                      {isActive && (
                        <View style={styles.activeBadge}>
                          <Text style={styles.activeBadgeText}>ACTIVE</Text>
                        </View>
                      )}
                      {isArchived && !isActive && (
                        <View style={styles.archivedBadge}>
                          <Text style={styles.archivedBadgeText}>ARCHIVED</Text>
                        </View>
                      )}
                    </View>
                    <Text style={styles.historyCardDate}>
                      {item.date ? `Updated ${item.date}` : 'Recent Consultation'}
                    </Text>
                  </View>

                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <TouchableOpacity
                      onPress={() => toggleArchiveSession(item.id, !isArchived)}
                      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                      style={{ padding: 4 }}
                      accessibilityLabel={isArchived ? 'Restore conversation' : 'Archive conversation'}
                    >
                      <Ionicons
                        name={isArchived ? 'arrow-undo-outline' : 'archive-outline'}
                        size={18}
                        color={isArchived ? Colors.primary : Colors.textMuted}
                      />
                    </TouchableOpacity>
                    <Ionicons name="chevron-forward" size={18} color={isActive ? Colors.primary : Colors.textMuted} />
                  </View>
                </TouchableOpacity>
              );
            }}
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: Spacing.md,
    paddingBottom: Spacing.md,
    paddingHorizontal: Spacing.sm,
    ...Shadows.md,
  },
  backBtn: {
    padding: Spacing.sm,
  },
  headerTitleContainer: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  headerAvatarWrap: {
    width: 44,
    height: 44,
    position: 'relative',
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerAvatar: {
    width: 44,
    height: 44,
    backgroundColor: '#FFF8F1',
    borderRadius: 22,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.75)',
  },
  chatheadImg: {
    width: '96%',
    height: '96%',
    resizeMode: 'contain',
  },
  onlineBadge: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 12,
    height: 12,
    backgroundColor: Colors.success,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: '#FFF8F1',
  },
  headerTitle: {
    color: '#fff',
    fontSize: 18,
    fontWeight: '800',
  },
  headerSub: {
    color: 'rgba(255,255,255,0.8)',
    fontSize: 12,
    fontWeight: '500',
  },
  container: {
    flex: 1,
  },
  chatList: {
    padding: Spacing.md,
    paddingBottom: Spacing.xl,
  },
  chatLimitBanner: {
    padding: Spacing.lg,
    backgroundColor: Colors.card,
    borderTopWidth: 1,
    borderTopColor: Colors.borderLight,
    alignItems: 'center',
    gap: 8,
  },
  chatLimitText: {
    fontSize: 14,
    color: Colors.textSecondary,
    textAlign: 'center',
    marginBottom: Spacing.sm,
  },
  chatLimitBtn: {
    backgroundColor: Colors.primary,
    paddingHorizontal: Spacing.xl,
    paddingVertical: 12,
    borderRadius: BorderRadius.full,
  },
  chatLimitBtnText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 15,
  },

  messageBubble: {
    flexDirection: 'row',
    marginBottom: Spacing.md,
    maxWidth: '85%',
  },
  userBubble: {
    alignSelf: 'flex-end',
  },
  aiBubble: {
    alignSelf: 'flex-start',
  },
  aiAvatar: {
    width: 32,
    height: 32,
    backgroundColor: '#FFF8F1',
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 8,
    marginTop: 4,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: Colors.primaryLight,
  },
  messageContent: {
    padding: 14,
    borderRadius: 20,
    ...Shadows.sm,
  },
  userContent: {
    backgroundColor: Colors.primary,
    borderTopRightRadius: 4,
  },
  aiContent: {
    backgroundColor: '#fff',
    borderTopLeftRadius: 4,
  },
  messageText: {
    fontSize: 15,
    lineHeight: 22,
  },
  userText: {
    color: '#fff',
  },
  aiText: {
    color: Colors.textPrimary,
  },

  typingIndicator: {
    paddingHorizontal: Spacing.lg,
    paddingBottom: Spacing.sm,
  },
  typingText: {
    color: Colors.textMuted,
    fontSize: 12,
    fontStyle: 'italic',
  },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    padding: Spacing.md,
    backgroundColor: '#fff',
    borderTopWidth: 1,
    borderColor: 'rgba(0,0,0,0.05)',
  },
  input: {
    flex: 1,
    backgroundColor: Colors.background,
    borderRadius: 20,
    paddingHorizontal: Spacing.lg,
    paddingTop: 14,
    paddingBottom: 14,
    fontSize: 15,
    color: Colors.textPrimary,
    maxHeight: 120,
  },
  sendBtn: {
    width: 44,
    height: 44,
    backgroundColor: Colors.primary,
    borderRadius: 22,
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: Spacing.sm,
    marginBottom: 2,
    ...Shadows.sm,
  },
  sendBtnDisabled: {
    backgroundColor: Colors.textMuted,
    opacity: 0.5,
  },

  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  headerHistoryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: BorderRadius.full,
    backgroundColor: 'rgba(255, 255, 255, 0.25)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.4)',
  },
  headerHistoryBtnText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '700',
  },
  headerIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  drawerOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    flexDirection: 'row',
    justifyContent: 'flex-start',
  },
  drawerSidebar: {
    width: '78%',
    maxWidth: 320,
    height: '100%',
    backgroundColor: '#171717',
    paddingTop: Platform.OS === 'ios' ? 52 : 36,
    paddingHorizontal: 14,
    paddingBottom: 24,
    ...Shadows.lg,
  },
  drawerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
    paddingHorizontal: 4,
  },
  drawerTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#ECECF1',
    flex: 1,
    marginRight: 8,
  },
  drawerHeaderIcons: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  drawerNewChatBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#202123',
    borderWidth: 1,
    borderColor: '#3E3F4B',
    borderRadius: 8,
    paddingVertical: 11,
    paddingHorizontal: 12,
    marginBottom: 14,
  },
  drawerNewChatText: {
    color: '#ECECF1',
    fontSize: 14,
    fontWeight: '600',
  },
  drawerListContent: {
    paddingVertical: 4,
  },
  drawerItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: 8,
    marginBottom: 4,
  },
  drawerItemActive: {
    backgroundColor: '#343541',
  },
  drawerItemTitle: {
    fontSize: 14,
    color: '#C5C5D2',
    flex: 1,
    fontWeight: '500',
  },
  drawerItemTitleActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },

  tabSegmentContainer: {
    flexDirection: 'row',
    backgroundColor: '#fff',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(0, 0, 0, 0.06)',
    gap: 8,
  },
  tabSegmentBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: BorderRadius.full || 20,
    backgroundColor: Colors.background,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  tabSegmentBtnActive: {
    backgroundColor: 'rgba(14, 165, 233, 0.1)',
    borderColor: 'rgba(14, 165, 233, 0.3)',
  },
  tabSegmentText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textMuted,
  },
  tabSegmentTextActive: {
    color: Colors.primary,
    fontWeight: '700',
  },

  historyTabContainer: {
    flex: 1,
    padding: Spacing.md,
    backgroundColor: Colors.background,
  },
  historyNewChatCard: {
    borderRadius: 16,
    overflow: 'hidden',
    marginBottom: 20,
    ...Shadows.sm,
  },
  historyNewChatGradient: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    gap: 12,
  },
  historyNewChatIcon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: '#FFF8F1',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.7)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  historyNewChatMascot: {
    width: 44,
    height: 48,
    resizeMode: 'contain',
    marginTop: 2,
  },
  historyNewChatTitle: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '700',
  },
  historyNewChatSub: {
    color: 'rgba(255, 255, 255, 0.85)',
    fontSize: 12,
    marginTop: 2,
  },
  historySectionTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 12,
    marginLeft: 4,
  },
  historyListContent: {
    paddingBottom: 24,
  },
  historyCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fff',
    padding: 14,
    borderRadius: 14,
    marginBottom: 10,
    gap: 12,
    borderWidth: 1,
    borderColor: 'rgba(0, 0, 0, 0.05)',
    ...Shadows.sm,
  },
  historyCardActive: {
    borderColor: Colors.primary,
    backgroundColor: Colors.primaryBg,
    borderWidth: 1.5,
  },
  historyCardIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: 'rgba(216, 141, 89, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyCardIconActive: {
    backgroundColor: Colors.primary,
  },
  historyCardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    marginBottom: 3,
  },
  historyCardTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.textPrimary,
    flex: 1,
  },
  historyCardTitleActive: {
    color: Colors.primary,
  },
  activeBadge: {
    backgroundColor: Colors.primary,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  activeBadgeText: {
    color: '#fff',
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  historyCardDate: {
    fontSize: 12,
    color: Colors.textMuted,
  },
  archivedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: Colors.primary + '14',
    borderBottomWidth: 1,
    borderBottomColor: Colors.primary + '25',
    paddingHorizontal: Spacing.md,
    paddingVertical: 10,
  },
  archivedBannerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  archivedBannerText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  archivedRestoreBtn: {
    backgroundColor: Colors.primary,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: BorderRadius.full,
  },
  archivedRestoreBtnText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '700',
  },
  historyFilterRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 14,
  },
  historyFilterChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: BorderRadius.full,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: Colors.border,
  },
  historyFilterChipActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  historyFilterChipText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.textSecondary,
  },
  historyFilterChipTextActive: {
    color: '#fff',
  },
  archivedBadge: {
    backgroundColor: Colors.textMuted + '22',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  archivedBadgeText: {
    color: Colors.textSecondary,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  historyEmptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 40,
    paddingHorizontal: Spacing.lg,
    gap: 8,
  },
  historyEmptyText: {
    fontSize: 13,
    color: Colors.textMuted,
    textAlign: 'center',
  },
});
