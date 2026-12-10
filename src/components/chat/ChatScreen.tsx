import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Alert, Animated, AppState, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useFonts } from 'expo-font';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DesignFonts, Palette } from '@/constants/designTokens';
import { useAuthStore } from '@/stores/useAuthStore';
import { useChatStore } from '@/stores/useChatStore';
import { CHAT_MESSAGE_LIMIT, isCoachConfigured } from '@/services/chatService';
import { MascotCharacter, type MascotState } from './mascot/MascotCharacter';
import { ChatIcon } from './ChatIcon';
import { ChatRoutineCards } from './ChatRoutineCards';
import { ChatUsageCard } from './ChatUsageCard';
import { ChatSkeleton } from './ChatSkeleton';

const suggestions = ['내일 운동 루틴 추천해줘', '내가 어려워하는 운동 개선점 알려줘', '이번 주 운동 계획 어떻게 해볼까?'];

export function ChatScreen({ conversation = false }: { conversation?: boolean }) {
  const insets = useSafeAreaInsets();
  const owner = useAuthStore(state => state.user?.id);
  const chat = useChatStore();
  const [fontsLoaded] = useFonts({
    [DesignFonts.regular]: require('@/assets/fonts/Pretendard-Regular.otf'),
    [DesignFonts.semibold]: require('@/assets/fonts/Pretendard-SemiBold.otf'),
  });
  const [active, setActive] = useState(false);
  const [draft, setDraft] = useState('');
  const [history, setHistory] = useState(false);
  const [editingHistory, setEditingHistory] = useState(false);
  useEffect(() => { if (!history) setEditingHistory(false); }, [history]);
  const [keyboard, setKeyboard] = useState(false);
  const [focusedInput, setFocusedInput] = useState(false);
  const [mascot, setMascot] = useState<MascotState>('idle');
  const tapTimes = useRef<number[]>([]);
  const tapReturn = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (tapReturn.current) clearTimeout(tapReturn.current); }, []);
  function reactToTap() {
    if (chat.pending) return;
    const now = Date.now();
    tapTimes.current = [...tapTimes.current.filter(time => now - time < 1200), now];
    const next = tapTimes.current.length >= 3 ? 'error' : 'done';
    setMascot(next);
    if (tapReturn.current) clearTimeout(tapReturn.current);
    tapReturn.current = setTimeout(() => {
      tapTimes.current = [];
      tapReturn.current = null;
      if (!useChatStore.getState().pending) setMascot('idle');
    }, next === 'error' ? 3000 : 2500);
  }
  const [atBottom, setAtBottom] = useState(true);
  const [footerHeight, setFooterHeight] = useState(180);
  const peek = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const animation = Animated.timing(peek, { toValue: conversation && !atBottom ? 1 : 0, duration: 240, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [conversation, atBottom, peek]);
  const follow = useRef(true);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const wasPending = useRef(false);
  const completedTurns = chat.messages.filter(message => message.role === 'assistant').length;
  const followupQuestion = suggestions[completedTurns % suggestions.length];
  const regular = fontsLoaded && styles.regular;
  const semi = fontsLoaded && styles.semi;
  const canSend = Boolean(owner && isCoachConfigured && chat.indexReady && !chat.pending && !chat.loadingIndex && !(chat.usage && chat.usage.remaining === 0 && Date.parse(chat.usage.resets_at) > Date.now()) && (!conversation || !chat.error) && (!conversation || !chat.expired));

  useFocusEffect(useCallback(() => {
    setActive(true);
    void useChatStore.getState().hydrate();
    return () => setActive(false);
  }, [owner]));
  useEffect(() => {
    if (!active || !owner) return;
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') void chat.hydrate(); });
    const resetsAt = chat.usage ? Date.parse(chat.usage.resets_at) : NaN;
    const delay = resetsAt - Date.now();
    const timer = Number.isFinite(delay) && delay > 0 ? setTimeout(() => void chat.refreshUsage(), Math.min(delay + 500, 604800500)) : undefined;
    return () => { subscription.remove(); clearTimeout(timer); };
  }, [active, owner, chat.usage?.resets_at]);
  useEffect(() => { setDraft(''); setHistory(false); }, [owner]);
  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const show = Keyboard.addListener(showEvent, () => setKeyboard(true));
    const hide = Keyboard.addListener(hideEvent, () => setKeyboard(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  useEffect(() => {
    if (chat.pending) setMascot(chat.partialAnswer ? 'streaming' : 'thinking');
    else if (chat.error) setMascot('error');
    else if (wasPending.current && chat.messages.at(-1)?.role === 'assistant') setMascot('done');
    wasPending.current = chat.pending;
  }, [chat.pending, chat.error, chat.messages, Boolean(chat.partialAnswer)]);
  useEffect(() => {
    if (chat.pending) return;
    if (draft || focusedInput) { setMascot('typing'); return; }
    const timer = setTimeout(() => { if (!tapReturn.current) setMascot('idle'); }, 2000);
    return () => clearTimeout(timer);
  }, [draft, focusedInput]);

  function submit(question: string) {
    if (!canSend || !question.trim()) return;
    Keyboard.dismiss();
    setDraft('');
    follow.current = true;
    setAtBottom(true);
    if (!conversation) {
      chat.newConversation();
      router.push('/coach-chat');
    }
    void useChatStore.getState().send(question);
  }
  function goBottom() {
    follow.current = true;
    setAtBottom(true);
    scroll.current?.scrollToEnd({ animated: true });
  }
  const character = (size: number) => <MascotCharacter state={mascot} size={size} active={active && !history}
    gazeTarget={focusedInput ? { x: 0, y: 2.5 } : { x: 0, y: 0 }} onStateChange={setMascot} />;

  return <KeyboardAvoidingView style={[styles.screen, !conversation && styles.landing]} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
    {!conversation && <Image source={require('@/assets/images/chat/glow.png')} style={styles.glow} contentFit="contain" accessible={false} pointerEvents="none" />}
    {conversation && <View pointerEvents="none" style={[styles.topFade, { height: insets.top + 76 }]} />}
    {!conversation && <View style={{ height: insets.top }} />}
    <View style={[styles.header, !conversation && styles.mainHeader, conversation && { position: 'absolute', top: insets.top, left: 0, right: 0 }]}>
      {conversation ? <Pressable accessibilityRole="button" accessibilityLabel="대화 메인으로 돌아가기" style={[styles.iconButton, styles.backShadow]} onPress={() => router.back()}><ChatIcon name="back" /></Pressable> : null}
      {!conversation && <Pressable accessibilityRole="button" accessibilityLabel="대화 히스토리" style={styles.iconButton} onPress={() => { Keyboard.dismiss(); setHistory(true); void chat.hydrate(); }}><ChatIcon name="history" /></Pressable>}
    </View>
    {!conversation && <View pointerEvents="box-none" style={[styles.heroOverlay, { top: insets.top + 60 }]}><Pressable accessibilityRole="button" accessibilityLabel="로피와 놀기" onPress={reactToTap}>{character(120)}</Pressable></View>}
    {conversation ? <ScrollView ref={scroll} style={[styles.thread, StyleSheet.absoluteFill]} contentContainerStyle={[styles.messages, { paddingTop: insets.top + 92, paddingBottom: footerHeight + 24 }]}
      keyboardShouldPersistTaps="handled" scrollEventThrottle={32}
      onScrollBeginDrag={() => { follow.current = false; }}
      onScroll={({ nativeEvent: e }) => {
        const bottom = e.contentSize.height - e.contentOffset.y - e.layoutMeasurement.height < 48;
        setAtBottom(bottom);
        follow.current = bottom;
      }}
      onContentSizeChange={() => { if (follow.current) scroll.current?.scrollToEnd({ animated: false }); }}>
      {chat.messages.map((message, index) => <View key={`${index}-${message.created_at}`} style={message.role === 'user' ? styles.userBubble : styles.answer}>
        <Text selectable style={[styles.body, regular]}>{message.content}</Text>
        {message.role === 'assistant' && Boolean(message.recommended_routines?.length) && <ChatRoutineCards cards={message.recommended_routines!} />}
      </View>)}
      {chat.pending ? <View accessibilityLiveRegion="polite" accessibilityLabel="로피가 답변을 생성하고 있어요">
        <View style={{ height: 80, marginBottom: 4 }}>{atBottom && character(80)}</View>
        <Text style={[styles.secondary, regular]}>{chat.statusText ?? '로피가 생각하는 중...'}</Text>
        {chat.partialAnswer ? <Text selectable style={[styles.body, regular]}>{chat.partialAnswer}</Text> : <ChatSkeleton active={active && !history} />}
      </View> : <View style={{ height: 80 }}>{atBottom && character(80)}</View>}
      {chat.error && <View accessibilityLiveRegion="polite" style={styles.error}>
        <Text style={[styles.body, regular]}>{chat.error}</Text>
        <Pressable accessibilityRole="button" disabled={chat.pending} style={styles.action} onPress={() => {
          if (chat.expired || !chat.errorRetryable) { chat.newConversation(); setDraft(''); }
          else void chat.retry();
        }}><Text style={[styles.actionText, semi]}>{chat.expired || !chat.errorRetryable ? '새 대화 시작' : '다시 확인하기'}</Text></Pressable>
      </View>}
      {!chat.messages.length && !chat.pending && !chat.error && <Text style={[styles.secondary, regular]}>로피에게 궁금한 운동을 물어보세요.</Text>}
    </ScrollView> : <ScrollView style={styles.thread} contentContainerStyle={styles.welcome} keyboardShouldPersistTaps="handled">
      <View style={styles.heroSpacer} />
      {!keyboard && <View style={styles.intro}>
        <Text style={[styles.title, semi]}>내일 할 운동,{ '\n' }로피에게 물어보세요!</Text>
        <Text style={[styles.subtitle, regular]}>오늘의 루틴, 주간 계획 제안부터{ '\n' }내가 자주 하는 실수 분석까지</Text>
      </View>}
      <View style={styles.suggestions}>
        {suggestions.map((question, index) => <Pressable key={question} accessibilityRole="button" disabled={!canSend} onPress={() => submit(question)}
          style={({ pressed }) => [styles.suggestion, index === 1 ? styles.rightSuggestion : { marginLeft: index === 0 ? 32 : 16 }, pressed && styles.suggestionPressed]}>
          <Text style={[styles.secondary, regular]}>{question}</Text>
        </Pressable>)}
      </View>

    </ScrollView>}
    <View onLayout={event => { if (conversation) setFooterHeight(event.nativeEvent.layout.height); }} style={[styles.footer, conversation && styles.conversationFooter, { paddingBottom: keyboard ? 16 : conversation ? Math.max(insets.bottom, 16) : Math.max(insets.bottom, 12) + 84 }]}>
      {conversation && <View pointerEvents="none" style={[styles.bottomFade, { top: !atBottom ? 60 : 0 }]} />}
      {conversation && <Animated.View pointerEvents="none" style={[styles.peekCharacter, { opacity: peek, transform: [{ translateY: peek.interpolate({ inputRange: [0, 1], outputRange: [48, 0] }) }] }]}>{character(80)}</Animated.View>}
      {conversation && !atBottom && <View style={styles.floatingRow}><View /><Pressable accessibilityRole="button" accessibilityLabel="최신 답변으로 이동" style={[styles.iconButton, styles.downShadow]} onPress={goBottom}><ChatIcon name="down" /></Pressable></View>}
      {conversation && !chat.pending && !chat.error && chat.messages.length > 0 && atBottom && <Pressable accessibilityRole="button" style={[styles.suggestion, styles.followup]} onPress={() => submit(followupQuestion)}><Text style={[styles.secondary, regular]}>{followupQuestion}</Text></Pressable>}
      {chat.usage?.remaining === 0 && Date.parse(chat.usage.resets_at) > Date.now() && <Text style={[styles.notice, regular]}>이번 주 이용 횟수를 모두 사용했어요. 초기화 후 다시 물어봐 주세요.</Text>}
      {!isCoachConfigured && <Text style={[styles.notice, regular]}>로피 연결을 준비하고 있어요.</Text>}
      {process.env.EXPO_PUBLIC_COACH_LOCAL_QA === 'true' && isCoachConfigured && !conversation && !keyboard && <Text style={[styles.previewNotice, regular]}>테스트 운동 기록을 바탕으로 답변해요.</Text>}
      {!owner && process.env.EXPO_PUBLIC_COACH_LOCAL_QA === 'true' && <Pressable accessibilityRole="button" style={styles.action} onPress={() => useAuthStore.getState().devLogin('로피 테스트')}><Text style={[styles.actionText, semi]}>로컬 테스트 계정으로 대화 시작</Text></Pressable>}
      {!owner && <Pressable accessibilityRole="button" onPress={() => router.push('/login')}><Text style={[styles.notice, regular]}>로그인하고 대화 시작하기</Text></Pressable>}
      {chat.storageError && <Pressable accessibilityRole="button" onPress={() => void chat.hydrate()}><Text style={[styles.notice, regular]}>{chat.storageError}</Text></Pressable>}
      <View style={styles.composer}>
        <TextInput accessibilityLabel="로피에게 질문 입력" style={[styles.input, regular]} value={draft} onChangeText={setDraft}
          onFocus={() => setFocusedInput(true)} onBlur={() => setFocusedInput(false)} editable={!conversation || !chat.expired}
          multiline maxLength={CHAT_MESSAGE_LIMIT} placeholder={conversation ? '로피에게 물어보기' : '내일 운동 뭐할까?'} placeholderTextColor="#959595" />
        <Pressable accessibilityRole="button" accessibilityLabel="질문 보내기" accessibilityState={{ disabled: !canSend || !draft.trim() }}
          disabled={!canSend || !draft.trim()} onPress={() => submit(draft)} style={[styles.send, (!canSend || !draft.trim()) && styles.disabled]}><ChatIcon name="send" /></Pressable>
      </View>
      {draft.length >= 1800 && <Text style={[styles.counter, regular]}>{draft.length} / 2,000</Text>}
      {!keyboard && <Text style={[styles.disclaimer, regular]}>{conversation ? 'AI 코치의 답변은 정확하지 않을 수 있어요.' : '로피는 기록을 바탕으로 운동을 제안하는 AI 코치에요.\n의료적 판단은 할 수 없고, 답변이 부정확할 수 있어요.'}</Text>}
    </View>
    <Modal visible={history} transparent animationType="slide" onRequestClose={() => setHistory(false)}>
      <View style={styles.scrim}><View accessibilityViewIsModal style={[styles.sheet, { marginTop: insets.top + 16, paddingBottom: Math.max(insets.bottom, 16) }]}>
        <View style={styles.sheetHeader}><View style={styles.historyTitleRow}><Text style={[styles.heading, semi]}>대화 히스토리</Text><Pressable accessibilityRole="button" accessibilityState={{ selected: editingHistory }} onPress={() => setEditingHistory(value => !value)} style={[styles.editButton, editingHistory && styles.editButtonActive]}><Text style={[styles.editLabel, semi, editingHistory && styles.editLabelActive]}>{editingHistory ? '완료' : '편집'}</Text></Pressable></View><Pressable accessibilityRole="button" accessibilityLabel="대화 히스토리 닫기" style={styles.iconButton} onPress={() => setHistory(false)}><ChatIcon name="close" /></Pressable></View>
        <ScrollView contentContainerStyle={styles.historyList}>
          {chat.loadingIndex && <ActivityIndicator accessibilityLabel="대화 목록을 불러오는 중" color={Palette.blue600} />}
          {!chat.sessions.length && !chat.loadingIndex && <Text style={[styles.secondary, regular]}>아직 나눈 대화가 없어요.</Text>}
          {chat.sessions.map(session => <Pressable key={session.session_id} accessibilityRole="button"
            accessibilityLabel={editingHistory ? `${session.title} 대화 삭제` : `${session.title} 대화 열기`}
            disabled={chat.pending || chat.loadingIndex} style={({ pressed }) => [styles.historyCard, styles.historyLink, pressed && styles.historyPressed]} onPress={() => {
              if (editingHistory) {
                if (Platform.OS === 'web') { if (window.confirm('이 대화를 삭제할까요?')) void chat.remove(session.session_id); }
                else Alert.alert('대화 삭제', '이 대화를 삭제할까요?', [{ text: '취소', style: 'cancel' }, { text: '삭제', style: 'destructive', onPress: () => void chat.remove(session.session_id) }]);
                return;
              }
              setHistory(false); router.push('/coach-chat'); void chat.open(session.session_id);
            }}><View style={styles.historyText}><Text numberOfLines={1} style={[styles.body, semi]}>{session.title}</Text><Text style={[styles.secondary, regular]}>{new Date(session.updated_at).toLocaleDateString('ko-KR')}</Text></View>
            {editingHistory ? <View style={styles.historyTrash}><Image source={require('@/assets/images/routine-detail/trash.svg')} style={{ width: 20, height: 20 }} contentFit="contain" accessible={false} /></View> : <ChatIcon name="chevron" />}
          </Pressable>)}
          {chat.sessions.length < chat.sessionTotal && <Pressable accessibilityRole="button" disabled={chat.loadingIndex || chat.pending} onPress={() => void chat.loadMoreSessions()} style={styles.action}><Text style={[styles.actionText, semi]}>이전 대화 더 보기</Text></Pressable>}
          {chat.storageError && <Pressable accessibilityRole="button" onPress={() => void chat.hydrate()}><Text style={[styles.notice, regular]}>{chat.storageError} 다시 확인하기</Text></Pressable>}
        </ScrollView>
        {chat.error && <Text accessibilityLiveRegion="polite" style={[styles.notice, regular]}>{chat.error}</Text>}
        <ChatUsageCard usage={chat.usage} loading={chat.usageLoading} error={chat.usageError} onRetry={() => void chat.refreshUsage()} />
      </View></View>
    </Modal>
  </KeyboardAvoidingView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: Palette.white },
  landing: { backgroundColor: Palette.gray100, backgroundImage: 'linear-gradient(to bottom, #F0F5FF 0%, #F2F2F2 73%)' },
  regular: { fontFamily: DesignFonts.regular, fontWeight: 'normal' },
  semi: { fontFamily: DesignFonts.semibold, fontWeight: 'normal' },
  glow: { position: 'absolute', width: 287, height: 266, top: 0, alignSelf: 'center' },
  header: { zIndex: 3, height: 76, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  iconButton: { width: 44, height: 44, borderRadius: 999, alignItems: 'center', justifyContent: 'center', backgroundColor: Palette.white },
  iconButtonSpacer: { width: 44, height: 44 },
  thread: { flex: 1 }, welcome: { flexGrow: 1 }, heroSpacer: { height: 104 },
  heroOverlay: { position: 'absolute', alignSelf: 'center', width: 120, height: 120, zIndex: 10, overflow: 'visible' },
  intro: { paddingHorizontal: 16, marginTop: 27 },
  title: { fontSize: 24, lineHeight: 32, letterSpacing: -0.48, color: Palette.gray900, textAlign: 'center', fontWeight: '600' },
  subtitle: { fontSize: 16, lineHeight: 24, letterSpacing: -0.32, color: Palette.gray600, textAlign: 'center', marginTop: 18 },
  suggestions: { paddingHorizontal: 16, paddingTop: 35, paddingBottom: 12, gap: 8, marginTop: 'auto' },
  suggestion: { alignSelf: 'flex-start', borderRadius: 999, borderWidth: 1, borderColor: Palette.gray100, backgroundColor: Palette.gray50, paddingVertical: 7, paddingHorizontal: 16 },
  rightSuggestion: { alignSelf: 'flex-end', marginRight: 16 }, followup: { alignSelf: 'flex-end', marginBottom: 12 },
  footer: { paddingHorizontal: 16, paddingTop: 4 },
  composer: { zIndex: 2, minHeight: 56, maxHeight: 160, flexDirection: 'row', alignItems: 'center', paddingLeft: 14, paddingRight: 6, paddingVertical: 4, borderWidth: 2, borderColor: Palette.blue200, borderRadius: 8, backgroundColor: Palette.white },
  input: { flex: 1, paddingTop: Platform.OS === 'ios' ? 11 : 8, paddingBottom: Platform.OS === 'ios' ? 11 : 8, fontSize: 16, lineHeight: 22, color: Palette.gray900, maxHeight: 144, textAlignVertical: 'center', includeFontPadding: false },
  send: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }, disabled: { opacity: 0.4 },
  disclaimer: { marginTop: 16, fontSize: 12, lineHeight: 18, letterSpacing: -0.24, color: Palette.gray600, textAlign: 'center' },
  counter: { textAlign: 'right', fontSize: 12, color: Palette.gray600, marginTop: 4 },
  messages: { padding: 16, gap: 16, paddingBottom: 24 },
  userBubble: { alignSelf: 'flex-end', maxWidth: '90%', backgroundColor: Palette.gray100, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 8, borderBottomRightRadius: 0 },
  answer: { alignSelf: 'stretch', paddingVertical: 8 },
  body: { fontSize: 16, lineHeight: 24, letterSpacing: -0.32, color: Palette.gray900 },
  secondary: { fontSize: 14, lineHeight: 22, letterSpacing: -0.28, color: Palette.gray600 },
  error: { gap: 12, alignItems: 'flex-start' }, action: { padding: 12, borderRadius: 8, backgroundColor: Palette.blue50 },
  actionText: { color: Palette.blue600, fontSize: 14, lineHeight: 22 },
  notice: { fontSize: 13, lineHeight: 20, color: Palette.gray700, paddingVertical: 8 },
  previewNotice: { fontSize: 12, lineHeight: 18, color: Palette.gray600, paddingBottom: 6, textAlign: 'center' },
  floatingRow: { height: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16, paddingHorizontal: 8 },
  conversationFooter: { position: 'absolute', bottom: 0, left: 0, right: 0, paddingTop: 16 },
  topFade: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 2, backgroundImage: 'linear-gradient(to bottom, #F2F2F2E6 71.032%, #F2F2F200 100%)' },
  bottomFade: { position: 'absolute', top: 60, bottom: 0, left: 0, right: 0, backgroundImage: 'linear-gradient(to bottom, #F2F2F200 0px, #F2F2F2E6 17px, #F2F2F2E6 100%)' },
  peekCharacter: { position: 'absolute', left: 16, top: 27, zIndex: 1 },
  backShadow: { boxShadow: '0px 0px 12px 0px rgba(0,0,0,0.08)' },
  downShadow: { boxShadow: '0px 0px 12px 0px rgba(0,0,0,0.16)' },
  suggestionPressed: { backgroundColor: Palette.gray200, borderColor: Palette.gray300, transform: [{ scale: 0.97 }] },
  scrim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)' },
  sheet: { flex: 1, backgroundColor: Palette.gray50, borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingHorizontal: 16, paddingTop: 20 },
  mainHeader: { justifyContent: 'flex-end' },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 },
  heading: { fontSize: 20, lineHeight: 28, color: Palette.gray900, fontWeight: '600' },
  historyList: { gap: 8 }, historyCard: { backgroundColor: Palette.white, borderWidth: 1, borderColor: Palette.gray100, borderRadius: 8 },
  historyLink: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12 }, historyText: { flex: 1, gap: 2 },
  historyTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  editButton: { width: 52, alignItems: 'center', justifyContent: 'center', borderRadius: 999, borderWidth: 1, borderColor: Palette.gray200, paddingHorizontal: 12, paddingVertical: 6 },
  editButtonActive: { backgroundColor: Palette.gray900, borderColor: Palette.gray900 },
  editLabel: { fontSize: 13, lineHeight: 18, color: Palette.gray600 },
  historyTrash: { width: 42, height: 42, borderRadius: 4, backgroundColor: '#FFEDF2', alignItems: 'center', justifyContent: 'center' },
  editLabelActive: { color: Palette.white },
  historyPressed: { backgroundColor: Palette.gray100 },
});
