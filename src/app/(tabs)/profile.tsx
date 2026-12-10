import { ScreenBackground } from '@/components/ScreenBackground';
import { getWeeklyGoalProgress } from '@/services/routineService';
import { getMondayOfWeek, toIsoDateString } from '@/services/weeklyPlanService';
import { Image as ExpoImage } from 'expo-image';
import { useFonts } from 'expo-font';
import { router, useFocusEffect } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useRef, useState } from 'react';
import { ageFromBirthDate } from '@/utils/birthDate';
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';


import { ApiError } from '@/services/api';
import { initCrossPlatformAlarm } from '@/services/inactivityAlarmService';
import { updateMyProfile } from '@/services/onboardingService';
import { getReportCalendar } from '@/services/reportService';
import { tokenStorage } from '@/services/tokenStorage';
import { showWeeklyGoalChanged, syncWeeklyGoal } from '@/services/weeklyGoalSync';
import { useAppSettingsStore } from '@/stores/useAppSettingsStore';
import { useAuthStore } from '@/stores/useAuthStore';
import { useOnboardingStore } from '@/stores/useOnboardingStore';
import {
  NICKNAME_REGEX,
  type DiscomfortArea,
  type DiscomfortSelection,
  type ExerciseGoal,
  type Gender,
  type ProfileUpdateRequest,
  type WeeklyWorkoutDays,
} from '@/types/onboarding';

type EditFieldType =
  | 'nickname'
  | 'profileMeta'
  | 'bodySpec'
  | 'goal'
  | 'weeklyWorkoutDays'
  | 'discomfort'
  | 'withdrawConfirm'
  | null;

type EditableField = Exclude<EditFieldType, 'withdrawConfirm' | null>;

/** 서버 검증 규칙(docs/onboarding-api.md 3장)과 같은 숫자 범위 */
const NUMBER_RULES: Record<'heightCm' | 'weightKg', { min: number; max: number; label: string }> = {
  heightCm: { min: 100, max: 250, label: '키' },
  weightKg: { min: 20, max: 300, label: '몸무게' },
};

/** 프로필 수정 실패 응답을 사용자 안내 문구로 바꿉니다 */
function toProfileUpdateMessage(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return '프로필을 저장하지 못했어요. 다시 시도해 주세요.';
  }
  switch (error.code) {
    case 'PROFILE_NICKNAME_DUPLICATED':
      return '이미 사용 중인 닉네임이에요. 다른 닉네임을 입력해 주세요.';
    case 'PROFILE_NICKNAME_INVALID':
      return '닉네임은 2~10자의 한글, 영문, 숫자만 사용할 수 있어요.';
    case 'INVALID_INPUT':
      return '입력한 값을 다시 확인해 주세요.';
    default:
      // 서버 detail·네트워크 오류 원문(서버 주소 포함)은 화면에 보여주지 않습니다
      return '프로필을 저장하지 못했어요. 다시 시도해 주세요.';
  }
}

const GENDER_OPTIONS: { value: Gender; label: string }[] = [
  { value: 'MALE', label: '남성' },
  { value: 'FEMALE', label: '여성' },
];

const GOAL_OPTIONS: { value: ExerciseGoal; label: string }[] = [
  { value: 'WEIGHT_LOSS', label: '체중 관리' },
  { value: 'STRENGTH', label: '근력 강화' },
  { value: 'ENDURANCE', label: '체력 향상' },
  { value: 'HABIT', label: '운동 습관 형성' },
];

const GOAL_LABEL_MAP: Record<ExerciseGoal, string> = {
  WEIGHT_LOSS: '체중 관리',
  STRENGTH: '근력 강화',
  ENDURANCE: '체력 향상',
  POSTURE: '자세 교정',
  HABIT: '운동 습관 형성',
};

const GOAL_ICONS = {
 WEIGHT_LOSS:require('../../../assets/images/profile/weight.svg'),
 STRENGTH:require('../../../assets/images/profile/strength.svg'),
 ENDURANCE:require('../../../assets/images/profile/endurance.svg'),
 HABIT:require('../../../assets/images/profile/habit.svg'),
};

const FREQUENCY_OPTIONS: { value: WeeklyWorkoutDays; label: string }[] = [
  { value: 3, label: '3회' },
  { value: 4, label: '4회' },
  { value: 5, label: '5회' },
  { value: 6, label: '6회' },
];

const DISCOMFORT_OPTIONS: { value: DiscomfortSelection; label: string }[] = [
  { value: 'NONE', label: '불편 부위 없음' },
  { value: 'NECK_SHOULDER', label: '목 / 어깨' },
  { value: 'ARM_WRIST', label: '팔 / 손목' },
  { value: 'BACK', label: '등 / 허리' },
  { value: 'LEG_ANKLE', label: '다리 / 발목' },
];

const DISCOMFORT_LABEL_MAP: Record<DiscomfortArea, string> = {
  NECK_SHOULDER: '목 / 어깨',
  ARM_WRIST: '팔 / 손목',
  BACK: '등 / 허리',
  LEG_ANKLE: '다리 / 발목',
};

function formatDiscomfortSummary(
  areas: DiscomfortArea[] | undefined,
  selections: DiscomfortSelection[],
): string {
  if (areas !== undefined) {
    return areas.length > 0
      ? areas.map((area) => DISCOMFORT_LABEL_MAP[area]).join(', ')
      : '없음';
  }
  const activeAreas = selections.filter(
    (item): item is DiscomfortArea => item !== 'NONE',
  );
  if (activeAreas.length > 0) {
    return activeAreas.map((area) => DISCOMFORT_LABEL_MAP[area]).join(', ');
  }
  return '없음';
}

const chevron = require('../../../assets/images/profile/main-chevron.svg');
const statArtwork = {
  completed: {
    icon: require('../../../assets/images/profile/completed-calendar.svg'),
  },
  streak: {
    icon: require('../../../assets/images/profile/streak-fire.svg'),
  },
};

function ProfileStat({ kind, value }: { kind: keyof typeof statArtwork; value: number | null }) {
  const completed = kind === 'completed';
  return (
    <View style={styles.statShadow}>
      <View style={styles.statCard}>
        <ExpoImage source={require('../../../assets/images/profile/stat-glow.png')} style={styles.statGlow} accessible={false} />
        <ExpoImage source={statArtwork[kind].icon} style={[styles.statIcon, completed && styles.calendarIcon]} accessible={false} />
        <Text style={styles.statLabel}>{completed ? '운동 완료' : '연속 달성'}</Text>
        <Text style={styles.statValue}>{value ?? '–'}<Text style={styles.statUnit}>{completed ? '일' : '주'}</Text></Text>
      </View>
    </View>
  );
}

export default function ProfileScreen() {
  const insets = useSafeAreaInsets();
  const [fontsLoaded, fontError] = useFonts({'Pretendard-Regular':require('../../../assets/fonts/Pretendard-Regular.otf'),'Pretendard-SemiBold':require('../../../assets/fonts/Pretendard-SemiBold.otf')});

  const user = useAuthStore((state) => state.user);
  const profile = useAuthStore((state) => state.profile);
  const loadMyAccount = useAuthStore((state) => state.loadMyAccount);
  const updateUserNickname = useAuthStore((state) => state.updateUserNickname);
  const updateProfile = useAuthStore((state) => state.updateProfile);
  const applyMeResponse = useAuthStore((state) => state.applyMeResponse);
  const logout = useAuthStore((state) => state.logout);
  const withdraw = useAuthStore((state) => state.withdraw);

  const pushEnabled = useAppSettingsStore((state) => state.pushEnabled);
  const hydrateAppSettings = useAppSettingsStore((state) => state.hydrate);
  const setPushEnabled = useAppSettingsStore((state) => state.setPushEnabled);

  const onboardingNickname = useOnboardingStore((state) => state.nickname);
  const onboardingGender = useOnboardingStore((state) => state.gender);
  const onboardingAge = useOnboardingStore((state) => state.age);
  const onboardingHeightCm = useOnboardingStore((state) => state.heightCm);
  const onboardingWeightKg = useOnboardingStore((state) => state.weightKg);
  const onboardingGoal = useOnboardingStore((state) => state.goal);
  const onboardingWeeklyDays = useOnboardingStore(
    (state) => state.weeklyWorkoutDays,
  );
  const onboardingDiscomforts = useOnboardingStore(
    (state) => state.discomfortSelections,
  );

  const setOnboardingNickname = useOnboardingStore(
    (state) => state.setNickname,
  );
  const setOnboardingGender = useOnboardingStore((state) => state.setGender);
  const setOnboardingAgeInput = useOnboardingStore(
    (state) => state.setAgeInput,
  );
  const setOnboardingHeightInput = useOnboardingStore(
    (state) => state.setHeightInput,
  );
  const setOnboardingWeightInput = useOnboardingStore(
    (state) => state.setWeightInput,
  );
  const setOnboardingGoal = useOnboardingStore((state) => state.setGoal);
  const setOnboardingWeeklyDays = useOnboardingStore(
    (state) => state.setWeeklyWorkoutDays,
  );
  const setOnboardingDiscomforts = useOnboardingStore(
    (state) => state.setDiscomfortSelections,
  );

  const [completedDays, setCompletedDays] = useState<number | null>(null);
  const [streakWeeks, setStreakWeeks] = useState<number | null>(null);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void hydrateAppSettings();
      setStreakWeeks(null);
      void (async () => {
        const token = await tokenStorage.getAccessToken();
        if (!token || !active) return;

        const now = new Date();
        await Promise.allSettled([
          loadMyAccount(),
          getWeeklyGoalProgress(toIsoDateString(getMondayOfWeek(now))).then(progress => {
            if (active) setStreakWeeks(progress.streakWeeks ?? null);
          }),
          getReportCalendar(now.getFullYear(), now.getMonth() + 1).then((calendar) => {
            if (!active) return;
            setCompletedDays(calendar.completedDays);
          }),
        ]);
      })();
      return () => {
        active = false;
      };
    }, [hydrateAppSettings, loadMyAccount]),
  );

  // 현재 표시할 프로필 값 (백엔드 프로필 -> 온보딩 스토어 -> 시안 기본값 순)
  const displayName =
    user?.nickname?.trim() || onboardingNickname.trim() || '역삼역날다람쥐';
  const effectiveGender: Gender = profile?.gender ?? onboardingGender ?? 'MALE';
  const effectiveAge: number = profile?.age ?? onboardingAge ?? 29;
  const effectiveHeightCm: number =
    profile?.heightCm ?? onboardingHeightCm ?? 185;
  const effectiveWeightKg: number =
    profile?.weightKg ?? onboardingWeightKg ?? 84;
  const effectiveGoal: ExerciseGoal =
    profile?.goal ?? onboardingGoal ?? 'ENDURANCE';
  const effectiveWeeklyDays: WeeklyWorkoutDays =
    profile?.weeklyWorkoutDays ?? onboardingWeeklyDays ?? 3;
  const discomfortLabel = formatDiscomfortSummary(
    profile?.discomfortAreas,
    onboardingDiscomforts,
  );

  // 모달 편집 상태
  const [activeField, setActiveField] = useState<EditFieldType>(null);
  const [draftText, setDraftText] = useState<string>('');
  const [draftHeightText, setDraftHeightText] = useState<string>('');
  const [draftWeightText, setDraftWeightText] = useState<string>('');
  const [draftGender, setDraftGender] = useState<Gender>(effectiveGender);
  const [draftGoal, setDraftGoal] = useState<ExerciseGoal>(effectiveGoal);
  const [draftWeeklyDays, setDraftWeeklyDays] =
    useState<WeeklyWorkoutDays>(effectiveWeeklyDays);
  const [draftDiscomforts, setDraftDiscomforts] = useState<
    DiscomfortSelection[]
  >(['NONE']);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const weeklyGoalSyncFailed = useRef(false);
  const [focusedInput, setFocusedInput] = useState<'nickname' | 'birthDate' | 'heightCm' | 'weightCm' | null>(null);
  const weightInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const [isWithdrawing, setIsWithdrawing] = useState<boolean>(false);
  const [withdrawError, setWithdrawError] = useState<string | null>(null);

  const openEditModal = (field: Exclude<EditFieldType, null>) => {
    switch (field) {
      case 'nickname':
        setDraftText(displayName);
        break;
      case 'profileMeta':
        setDraftGender(effectiveGender);
        setDraftText(profile?.birthDate ?? '');
        break;
      case 'bodySpec':
        setDraftHeightText(String(effectiveHeightCm));
        setDraftWeightText(String(effectiveWeightKg));
        break;
      case 'goal':
        setDraftGoal(effectiveGoal);
        break;
      case 'weeklyWorkoutDays':
        setDraftWeeklyDays(effectiveWeeklyDays);
        break;
      case 'discomfort': {
        if (profile?.discomfortAreas !== undefined) {
          setDraftDiscomforts(
            profile.discomfortAreas.length > 0 ? [...profile.discomfortAreas] : ['NONE'],
          );
        } else if (onboardingDiscomforts.length > 0) {
          setDraftDiscomforts([...onboardingDiscomforts]);
        } else {
          setDraftDiscomforts(['NONE']);
        }
        break;
      }
      case 'withdrawConfirm':
        setWithdrawError(null);
        break;
    }
    setSaveError(null);
    setActiveField(field);
  };

  const closeModal = () => {
    if (isWithdrawing || isSaving) return;
    setFocusedInput(null);
    setWithdrawError(null);
    setSaveError(null);
    setActiveField(null);
  };

  const toggleDraftDiscomfort = (selection: DiscomfortSelection) => {
    setDraftDiscomforts((prev) => {
      if (selection === 'NONE') {
        return ['NONE'];
      }
      const withoutNone = prev.filter((item) => item !== 'NONE');
      const exists = withoutNone.includes(selection);
      const next = exists
        ? withoutNone.filter((item) => item !== selection)
        : [...withoutNone, selection];
      return next.length > 0 ? next : ['NONE'];
    });
  };

  /**
   * 편집 중인 항목을 PATCH /api/v1/users/me/profile 요청으로 만듭니다.
   * 값이 바뀌지 않았으면 null, 입력이 규칙에 맞지 않으면 error를 돌려줍니다.
   */
  const buildProfileUpdate = (
    field: EditableField,
  ): { request: ProfileUpdateRequest | null } | { error: string } => {
    switch (field) {
      case 'nickname': {
        const nickname = draftText.trim();
        if (!NICKNAME_REGEX.test(nickname)) {
          return { error: '닉네임은 2~10자의 한글, 영문, 숫자만 사용할 수 있어요.' };
        }
        return { request: nickname === user?.nickname ? null : { nickname } };
      }
      case 'profileMeta': {
        const birthDate = draftText.trim();
        const parts = birthDate.split('-');
        const age = ageFromBirthDate(parts[0] ?? '', parts[1] ?? '', parts[2] ?? '');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate) || age === null || age < 14 || age > 100) {
          return { error: '생년월일을 YYYY-MM-DD 형식으로 입력해주세요. 만 14~100세만 사용할 수 있어요.' };
        }
        const patch: ProfileUpdateRequest = {};
        if (draftGender !== effectiveGender) patch.gender = draftGender;
        if (birthDate !== profile?.birthDate) patch.birthDate = birthDate;
        return { request: Object.keys(patch).length > 0 ? patch : null };
      }
      case 'bodySpec': {
        const hRule = NUMBER_RULES.heightCm;
        const wRule = NUMBER_RULES.weightKg;
        const heightCm = Number(draftHeightText);
        const weightKg = Number(draftWeightText);
        if (!draftHeightText || !Number.isInteger(heightCm) || heightCm < hRule.min || heightCm > hRule.max) {
          return { error: `${hRule.label}는 ${hRule.min}~${hRule.max} 사이로 입력해 주세요.` };
        }
        if (!draftWeightText || !Number.isInteger(weightKg) || weightKg < wRule.min || weightKg > wRule.max) {
          return { error: `${wRule.label}는 ${wRule.min}~${wRule.max} 사이로 입력해 주세요.` };
        }
        const patch: ProfileUpdateRequest = {};
        if (heightCm !== effectiveHeightCm) patch.heightCm = heightCm;
        if (weightKg !== effectiveWeightKg) patch.weightKg = weightKg;
        return { request: Object.keys(patch).length > 0 ? patch : null };
      }
      case 'goal':
        return { request: draftGoal === effectiveGoal ? null : { goal: draftGoal } };
      case 'weeklyWorkoutDays':
        return {
          request:
            draftWeeklyDays === effectiveWeeklyDays ? null : { weeklyWorkoutDays: draftWeeklyDays },
        };
      case 'discomfort': {
        const areas = draftDiscomforts.filter(
          (item): item is DiscomfortArea => item !== 'NONE',
        );
        const current = profile?.discomfortAreas ?? [];
        const unchanged =
          profile !== null &&
          areas.length === current.length &&
          areas.every((area) => current.includes(area));
        // '해당 없음'은 빈 배열로 보냅니다
        return { request: unchanged ? null : { discomfortAreas: areas } };
      }
    }
  };

  /** [DEV] 토큰 없는 로컬 테스트 모드: 서버 대신 앱 스토어에만 반영합니다 */
  const applyLocally = (request: ProfileUpdateRequest) => {
    const { nickname, ...profileFields } = request;
    if (nickname) {
      updateUserNickname(nickname);
      setOnboardingNickname(nickname);
    }
    if (Object.keys(profileFields).length > 0) {
      const birth = profileFields.birthDate?.split('-');
      const age = birth ? ageFromBirthDate(birth[0], birth[1], birth[2]) : null;
      updateProfile({ ...profileFields, ...(age === null ? {} : { age }) });
      if (birth) {
        const store = useOnboardingStore.getState();
        store.setBirthDatePart('birthYear', birth[0]);
        store.setBirthDatePart('birthMonth', birth[1]);
        store.setBirthDatePart('birthDay', birth[2]);
      }
    }
    if (profileFields.gender) setOnboardingGender(profileFields.gender);
    if (profileFields.age) setOnboardingAgeInput(String(profileFields.age));
    if (profileFields.heightCm) setOnboardingHeightInput(String(profileFields.heightCm));
    if (profileFields.weightKg) setOnboardingWeightInput(String(profileFields.weightKg));
    if (profileFields.goal) setOnboardingGoal(profileFields.goal);
    if (profileFields.weeklyWorkoutDays) setOnboardingWeeklyDays(profileFields.weeklyWorkoutDays);
    if (profileFields.discomfortAreas) setOnboardingDiscomforts(draftDiscomforts);
  };

  const handleSaveField = async () => {
    if (!activeField || activeField === 'withdrawConfirm') return;
    if (isSaving) return;

    const result = buildProfileUpdate(activeField);
    if ('error' in result) {
      setSaveError(result.error);
      return;
    }
    // 값이 같아도 앞선 목표 동기화가 실패했다면 다시 전달합니다
    const retryGoalSync = activeField === 'weeklyWorkoutDays' && weeklyGoalSyncFailed.current;
    if (!result.request && !retryGoalSync) {
      closeModal();
      return;
    }

    const accessToken = await tokenStorage.getAccessToken();
    if (!accessToken) {
      if (result.request) applyLocally(result.request);
      closeModal();
      if (result.request?.weeklyWorkoutDays) showWeeklyGoalChanged();
      return;
    }

    setIsSaving(true);
    setSaveError(null);
    try {
      if (result.request) applyMeResponse(await updateMyProfile(result.request));
      if (activeField === 'weeklyWorkoutDays') weeklyGoalSyncFailed.current = !(await syncWeeklyGoal());
      setActiveField(null);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'PROFILE_NOT_ONBOARDED') {
        // 온보딩을 마치지 않은 계정은 온보딩부터 진행합니다
        setActiveField(null);
        useOnboardingStore.getState().resetOnboarding();
        router.replace('/onboarding');
        return;
      }
      // 401(세션 만료·탈퇴)은 apiFetch가 로그인 화면으로 보냅니다
      setSaveError(toProfileUpdateMessage(error));
    } finally {
      setIsSaving(false);
    }
  };

  const handleTogglePush = async (next: boolean) => {
    if (next) {
      await initCrossPlatformAlarm();
    }
    await setPushEnabled(next);
  };

  const handlePressLogout = () => {
    Alert.alert('로그아웃', '현재 계정에서 로그아웃하시겠어요?', [
      { text: '취소', style: 'cancel' },
      {
        text: '로그아웃',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            await logout();
            router.replace('/login');
          })();
        },
      },
    ]);
  };

  const handleConfirmWithdraw = async () => {
    if (isWithdrawing) return;
    setIsWithdrawing(true);
    setWithdrawError(null);

    try {
      await withdraw();
      setActiveField(null);
      router.replace('/login');
    } catch {
      setWithdrawError('회원 탈퇴 처리 중 문제가 발생했어요. 네트워크 연결을 확인한 뒤 다시 시도해 주세요.');
    } finally {
      setIsWithdrawing(false);
    }
  };

  const renderSaveFooter = (options?: { inlineError?: boolean }) => {
    return (
      <View style={styles.sheetFooter}>
        {!options?.inlineError && saveError ? (
          <Text style={styles.saveErrorText}>{saveError}</Text>
        ) : null}
        <Pressable
          accessibilityRole="button"
          disabled={isSaving}
          onPress={() => {
            void handleSaveField();
          }}
          style={({ pressed }) => [
            styles.saveButton,
            isSaving && styles.saveButtonDisabled,
            pressed && !isSaving && styles.pressed,
          ]}>
          {isSaving ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text style={styles.saveButtonText}>
              저장하기
            </Text>
          )}
        </Pressable>
      </View>
    );
  };

  const renderSheetHeader = (title: string) => (
    <View style={styles.sheetHeader}>
      <Text style={styles.sheetTitle}>{title}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="닫기"
        hitSlop={10}
        onPress={closeModal}
        style={({ pressed }) => [styles.sheetCloseButton, pressed && styles.pressed]}>
        <ExpoImage source={require('../../../assets/images/profile/close.svg')} style={{width:24,height:24}}/>
      </Pressable>
    </View>
  );

  const infoRows: {
    key: Exclude<EditFieldType, 'nickname' | 'profileMeta' | 'withdrawConfirm' | null>;
    label: string;
    value: string;
  }[] = [
    {
      key: 'goal',
      label: '운동 목표',
      value: GOAL_LABEL_MAP[effectiveGoal],
    },
    {
      key: 'weeklyWorkoutDays',
      label: '희망 운동 빈도',
      value: `주 ${effectiveWeeklyDays}회`,
    },
    {
      key: 'bodySpec',
      label: '신체 정보',
      value: `${effectiveHeightCm}cm / ${effectiveWeightKg}kg`,
    },
    {
      key: 'discomfort',
      label: '불편 부위',
      value: discomfortLabel,
    },
  ];

  const genderLabel = effectiveGender === 'MALE' ? '남성' : '여성';

  if (!fontsLoaded && !fontError) return <View style={styles.safeArea} />;

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <ScreenBackground />
      <StatusBar style="dark" />

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, 16) + 100 },
        ]}
        showsVerticalScrollIndicator={false}>
        <View style={styles.profileSection}>
        {/* 1. 프로필 아바타 및 닉네임·성별/생년월일 영역 */}
        <View style={styles.profileRow}>
          <View style={styles.avatarCircle}>
            {user?.profileImageUrl ? (
              <Image
                source={{ uri: user.profileImageUrl }}
                style={styles.avatarImage}
              />
            ) : (
              <ExpoImage source={require('../../../assets/images/profile/main-avatar.svg')} style={styles.avatarImage}/>
            )}
          </View>

          <View style={styles.profileInfo}>
            <View style={styles.nicknameRow}>
              <Text style={styles.nicknameText} numberOfLines={1}>
                {displayName}
              </Text>
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="성별 및 생년월일 수정"
              hitSlop={6}
              onPress={() => openEditModal('profileMeta')}
              style={({ pressed }) => pressed && styles.pressed}>
              <Text style={styles.profileSubText}>
                {`${genderLabel} · ${effectiveAge}세`}
              </Text>
            </Pressable>
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => openEditModal('nickname')}
            style={({ pressed }) => [styles.editBadgeButton, pressed && styles.pressed]}>
            <Text style={styles.editBadgeText}>닉네임 변경</Text>
          </Pressable>
        </View>
        <View style={styles.statsRow}>
          <ProfileStat kind="completed" value={completedDays} />
          <ProfileStat kind="streak" value={streakWeeks} />
        </View>
        </View>

        <View style={styles.infoList}>
          {infoRows.map((row, index) => (
            <Pressable
              key={row.key}
              accessibilityRole="button"
              accessibilityLabel={`${row.label} ${row.value} 변경`}
              onPress={() => openEditModal(row.key)}
              style={({ pressed }) => [
                styles.infoRow,
                index < infoRows.length - 1 && styles.rowBorder,
                pressed && styles.pressed,
              ]}>
              <Text style={styles.infoLabel}>{row.label}</Text>

              <View style={styles.infoRight}>
                <Text style={styles.infoValue} numberOfLines={1} ellipsizeMode="tail">
                  {row.value}
                </Text>
                <ExpoImage source={chevron} style={{width:24,height:24}}/>
              </View>
            </Pressable>
          ))}
        </View>

        <Pressable
          accessibilityRole="switch"
          accessibilityLabel="푸시 알림"
          accessibilityState={{ checked: pushEnabled }}
          onPress={() => void handleTogglePush(!pushEnabled)}
          style={styles.settingToggleRow}>
          <Text style={styles.infoLabel}>푸시 알림</Text>
          <View style={[styles.toggleTrack, pushEnabled && styles.toggleOn]}>
            <View style={styles.toggleThumb} />
          </View>
        </Pressable>

        <View style={styles.accountGroup}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="로그아웃"
          onPress={handlePressLogout}
          style={({ pressed }) => [
            styles.accountRow,
            pressed && styles.pressed,
          ]}>
          <Text style={styles.infoLabel}>로그아웃</Text>
          <ExpoImage source={chevron} style={{width:24,height:24}}/>
        </Pressable>

        <View style={styles.thinDivider} />

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="회원 탈퇴"
          onPress={() => openEditModal('withdrawConfirm')}
          style={({ pressed }) => [
            styles.accountRow,
            pressed && styles.pressed,
          ]}>
          <Text style={styles.withdrawText}>회원 탈퇴</Text>
          <ExpoImage source={chevron} style={{width:24,height:24}}/>
        </Pressable>
        </View>
      </ScrollView>

      {/* 6. 항목 편집 & 회원 탈퇴 바텀시트 모달 */}
      <Modal
        visible={activeField !== null}
        transparent
        animationType="slide"
        onRequestClose={closeModal}>
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          {activeField === 'withdrawConfirm' ? (
            <Pressable style={styles.modalDismissArea} onPress={closeModal} />
          ) : null}

          {activeField !== null ? (
            <View
              style={[
                activeField === 'withdrawConfirm'
                  ? styles.withdrawSheetContainer
                  : [styles.fullSheetContainer, { marginTop: insets.top + 12 }],
                { paddingBottom: insets.bottom },
              ]}>
              {activeField === 'withdrawConfirm' ? (
                <View style={styles.sheetHandle} />
              ) : null}

              {/* 닉네임 변경 모달 (MP01-1 ~ MP01-3) */}
              {activeField === 'nickname' && (
                <View style={styles.sheetBody}>
                  {renderSheetHeader('닉네임 변경')}

                  <View style={styles.sheetContent}>
                    <View
                      style={[
                        styles.inputBox,
                        focusedInput === 'nickname' && styles.inputBoxFocused,
                        saveError && styles.inputBoxError,
                      ]}>
                      <TextInput
                        value={draftText}
                        onChangeText={(text) => {
                          setDraftText(text);
                          if (saveError) setSaveError(null);
                        }}
                        onFocus={() => setFocusedInput('nickname')}
                        onBlur={() => setFocusedInput((prev) => (prev === 'nickname' ? null : prev))}
                        keyboardType="default"
                        maxLength={10}
                        placeholder="닉네임을 입력해주세요"
                        placeholderTextColor="#959595"
                        style={styles.inputField}
                      />
                      {focusedInput === 'nickname' && draftText.length > 0 ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel="입력 지우기"
                          hitSlop={8}
                          onPress={() => {
                            setDraftText('');
                            if (saveError) setSaveError(null);
                          }}
                          style={styles.clearButton}>
                          <Text style={styles.clearButtonText}>✕</Text>
                        </Pressable>
                      ) : null}
                    </View>
                    {saveError ? (
                      <Text style={styles.inlineErrorText}>{saveError}</Text>
                    ) : null}
                  </View>

                  {renderSaveFooter({ inlineError: true })}
                </View>
              )}

              {/* 성별 및 생년월일 변경 모달 */}
              {activeField === 'profileMeta' && (
                <View style={styles.sheetBody}>
                  {renderSheetHeader('성별 및 생년월일 변경')}
                  <View style={styles.sheetContent}>
                    <View style={styles.optionGroup}>
                      <View style={styles.genderRow}>
                        {GENDER_OPTIONS.map((item) => {
                          const selected = draftGender === item.value;
                          return (
                            <Pressable
                              key={item.value}
                              accessibilityRole="button"
                              onPress={() => setDraftGender(item.value)}
                              style={[
                                styles.optionCard,
                                styles.genderOptionCard,
                                selected && styles.optionCardSelected,
                              ]}>
                              <Text
                                style={[
                                  styles.optionCardText,
                                  selected && styles.optionCardTextSelected,
                                ]}>
                                {item.label}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>

                      <View
                        style={[
                          styles.inputBox,
                          focusedInput === 'birthDate' && styles.inputBoxFocused,
                          saveError && styles.inputBoxError,
                        ]}>
                        <TextInput
                          value={draftText}
                          onChangeText={(text) => {
                            setDraftText(text.replace(/[^0-9-]/g, ''));
                            if (saveError) setSaveError(null);
                          }}
                          onFocus={() => setFocusedInput('birthDate')}
                          onBlur={() => setFocusedInput((prev) => (prev === 'birthDate' ? null : prev))}
                          keyboardType="default"
                          maxLength={10}
                          placeholder="생년월일 (YYYY-MM-DD)"
                          placeholderTextColor="#959595"
                          style={styles.inputField}
                        />
                        {focusedInput === 'birthDate' && draftText.length > 0 ? (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel="입력 지우기"
                            hitSlop={8}
                            onPress={() => setDraftText('')}
                            style={styles.clearButton}>
                            <Text style={styles.clearButtonText}>✕</Text>
                          </Pressable>
                        ) : null}
                      </View>
                    </View>
                  </View>

                  {renderSaveFooter()}
                </View>
              )}

              {/* 신체 정보 (키 / 몸무게) 통합 변경 모달 (MP04, MP04-1) */}
              {activeField === 'bodySpec' && (
                <View style={styles.sheetBody}>
                  {renderSheetHeader('신체 정보 변경')}
                  <View style={[styles.sheetContent, styles.bodySpecGroup]}>
                    <View style={styles.bodySpecField}>
                      <Text style={styles.bodySpecLabel}>키(cm)</Text>
                      <View
                        style={[
                          styles.inputBox,
                          focusedInput === 'heightCm' && styles.inputBoxFocused,
                        ]}>
                        <TextInput
                          value={draftHeightText}
                          onChangeText={(text) => {
                            setDraftHeightText(text.replace(/[^0-9]/g, ''));
                            if (saveError) setSaveError(null);
                          }}
                          onFocus={() => setFocusedInput('heightCm')}
                          onBlur={() => setFocusedInput((prev) => (prev === 'heightCm' ? null : prev))}
                          keyboardType="number-pad"
                          maxLength={3}
                          placeholder="예: 180"
                          placeholderTextColor="#959595"
                          style={styles.inputField}
                        />
                        {focusedInput === 'heightCm' && draftHeightText.length > 0 ? (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel="키 지우기"
                            hitSlop={8}
                            onPress={() => setDraftHeightText('')}
                            style={styles.clearButton}>
                            <Text style={styles.clearButtonText}>✕</Text>
                          </Pressable>
                        ) : null}
                      </View>
                    </View>
                    <View style={styles.bodySpecField}>
                      <Text style={styles.bodySpecLabel}>몸무게(kg)</Text>
                      <View
                        style={[
                          styles.inputBox,
                          focusedInput === 'weightCm' && styles.inputBoxFocused,
                        ]}>
                        <TextInput
                          ref={weightInputRef}
                          value={draftWeightText}
                          onChangeText={(text) => {
                            setDraftWeightText(text.replace(/[^0-9]/g, ''));
                            if (saveError) setSaveError(null);
                          }}
                          onFocus={() => setFocusedInput('weightCm')}
                          onBlur={() => setFocusedInput((prev) => (prev === 'weightCm' ? null : prev))}
                          keyboardType="number-pad"
                          maxLength={3}
                          placeholder="예: 80"
                          placeholderTextColor="#959595"
                          style={styles.inputField}
                        />
                        {focusedInput === 'weightCm' && draftWeightText.length > 0 ? (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel="몸무게 지우기"
                            hitSlop={8}
                            onPress={() => setDraftWeightText('')}
                            style={styles.clearButton}>
                            <Text style={styles.clearButtonText}>✕</Text>
                          </Pressable>
                        ) : null}
                      </View>
                    </View>
                  </View>

                  {renderSaveFooter()}
                </View>
              )}

              {/* 운동 목표 선택 모달 (MP02) */}
              {activeField === 'goal' && (
                <View style={styles.sheetBody}>
                  {renderSheetHeader('운동 목표 변경')}
                  <View style={[styles.sheetContent,styles.optionContent]}>
                    <View style={styles.optionGroup}>
                      {GOAL_OPTIONS.map((item) => {
                        const selected = draftGoal === item.value;
                        return (
                          <Pressable
                            key={item.value}
                            accessibilityRole="button"
                            onPress={() => setDraftGoal(item.value)}
                            style={({pressed})=>[
                              styles.optionCard,
                              selected && styles.optionCardSelected,
                              pressed && styles.pressed,
                            ]}>
                            <View style={styles.optionRowLeft}>
                              <ExpoImage source={GOAL_ICONS[item.value as keyof typeof GOAL_ICONS]} tintColor={selected?'#2060DF':'#535353'} style={styles.goalIcon}/>
                              <Text
                                style={[
                                  styles.optionCardText,
                                  selected && styles.optionCardTextSelected,
                                ]}>
                                {item.label}
                              </Text>
                            </View>
                            {item.value === 'HABIT' ? (
                              <View style={styles.beginnerBadge}>
                                <Text style={styles.beginnerBadgeText}>초심자 추천</Text>
                              </View>
                            ) : null}
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>

                  {renderSaveFooter()}
                </View>
              )}

              {/* 희망 운동 빈도 선택 모달 (MP03) */}
              {activeField === 'weeklyWorkoutDays' && (
                <View style={styles.sheetBody}>
                  {renderSheetHeader('희망 운동 빈도 변경')}
                  <View style={[styles.sheetContent,styles.optionContent]}>
                    <View style={styles.optionGroup}>
                      {FREQUENCY_OPTIONS.map((item) => {
                        const selected = draftWeeklyDays === item.value;
                        return (
                          <Pressable
                            key={item.value}
                            accessibilityRole="button"
                            onPress={() => setDraftWeeklyDays(item.value)}
                            style={({pressed})=>[
                              styles.optionCard,
                              selected && styles.optionCardSelected,
                              pressed && styles.pressed,
                            ]}>
                            <Text
                              style={[
                                styles.optionCardText,
                                selected && styles.optionCardTextSelected,
                              ]}>
                              {item.label}
                            </Text>
                            {item.value === 3 ? (
                              <View style={styles.beginnerBadge}>
                                <Text style={styles.beginnerBadgeText}>초심자 추천</Text>
                              </View>
                            ) : null}
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>

                  {renderSaveFooter()}
                </View>
              )}

              {/* 불편 부위 선택 모달 (MP05) */}
              {activeField === 'discomfort' && (
                <View style={styles.sheetBody}>
                  {renderSheetHeader('불편 부위 변경')}
                  <View style={styles.sheetContent}>
                    <View style={styles.optionGroup}>
                      {DISCOMFORT_OPTIONS.map((item) => {
                        const selected = draftDiscomforts.includes(item.value);
                        return (
                          <Pressable
                            key={item.value}
                            accessibilityRole="button"
                            onPress={() => toggleDraftDiscomfort(item.value)}
                            style={({pressed})=>[
                              styles.optionCard,
                              selected && styles.optionCardSelected,
                              pressed && styles.pressed,
                            ]}>
                            <Text
                              style={[
                                styles.optionCardText,
                                selected && styles.optionCardTextSelected,
                              ]}>
                              {item.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>

                  {renderSaveFooter()}
                </View>
              )}

              {/* 회원 탈퇴 확인 모달 */}
              {activeField === 'withdrawConfirm' && (
                <>
                  <Text style={styles.sheetTitle}>정말 탈퇴하시겠어요?</Text>

                  <View style={styles.withdrawNoticeBox}>
                    <Text style={styles.withdrawNoticeTitle}>
                      탈퇴 전 꼭 확인해 주세요
                    </Text>
                    <Text style={styles.withdrawNoticeItem}>
                      • 신체 프로필, 운동 목표, 불편 부위 등 개인 맞춤 설정이 즉시 삭제되며 복구할 수 없어요.
                    </Text>
                    <Text style={styles.withdrawNoticeItem}>
                      • 소셜 계정 연동이 해제되어 같은 계정으로 다시 로그인하면 신규 회원으로 시작하게 돼요.
                    </Text>
                  </View>

                  {withdrawError ? (
                    <Text style={styles.withdrawErrorText}>{withdrawError}</Text>
                  ) : null}

                  <View style={styles.withdrawButtonRow}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="탈퇴 취소"
                      disabled={isWithdrawing}
                      onPress={closeModal}
                      style={({ pressed }) => [
                        styles.withdrawCancelButton,
                        pressed && !isWithdrawing && styles.pressed,
                      ]}>
                      <Text style={styles.withdrawCancelButtonText}>취소</Text>
                    </Pressable>

                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="회원 탈퇴 확정"
                      disabled={isWithdrawing}
                      onPress={() => void handleConfirmWithdraw()}
                      style={({ pressed }) => [
                        styles.withdrawConfirmButton,
                        isWithdrawing && styles.withdrawButtonDisabled,
                        pressed && !isWithdrawing && styles.pressed,
                      ]}>
                      {isWithdrawing ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={styles.withdrawConfirmButtonText}>
                          탈퇴하기
                        </Text>
                      )}
                    </Pressable>
                  </View>
                </>
              )}
            </View>
          ) : null}
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#F2F2F4' },
  scrollView: { flex: 1 },
  scrollContent: { paddingHorizontal: 16 },
  profileSection: { paddingBottom: 12 },
  optionContent: { paddingVertical: 24 },
  profileRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 24, paddingRight: 4, gap: 4 },
  avatarCircle: { width: 60, height: 60, borderRadius: 30, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  avatarImage: { width: 50, height: 50, borderRadius: 25 },
  profileInfo: { flex: 1 },
  nicknameRow: { flexDirection: 'row' },
  nicknameText: { flexShrink: 1, fontFamily: 'Pretendard-SemiBold', color: '#1F1F1F', fontSize: 18, lineHeight: 26, letterSpacing: -0.36, includeFontPadding: false },
  editBadgeButton: { height: 36, paddingHorizontal: 10, borderRadius: 8, backgroundColor: '#DCE9FF', alignItems: 'center', justifyContent: 'center' },
  editBadgeText: { fontFamily: 'Pretendard-SemiBold', color: '#2060DF', fontSize: 14, lineHeight: 22, letterSpacing: -0.28, includeFontPadding: false },
  profileSubText: { fontFamily: 'Pretendard-SemiBold', color: '#727272', fontSize: 13, lineHeight: 18, letterSpacing: -0.26, includeFontPadding: false },
  statsRow: { flexDirection: 'row', gap: 12 },
  statShadow: { flex: 1, borderRadius: 8, backgroundColor: '#FFFFFF', boxShadow: '4px 4px 16px rgba(32, 96, 223, 0.08)' },
  statCard: { borderRadius: 8, overflow: 'hidden', padding: 16, gap: 4 },
  statGlow: { position: 'absolute', width: 340, height: 340, right: -155, top: -55 },
  statIcon: { position: 'absolute', width: 64.76, height: 64.76, right: -11, top: 38, transform: [{ rotate: '-15deg' }] },
  calendarIcon: { top: 42 },
  statLabel: { fontFamily: 'Pretendard-SemiBold', color: '#727272', fontSize: 13, lineHeight: 18, letterSpacing: -0.26, includeFontPadding: false },
  statValue: { fontFamily: 'Pretendard-SemiBold', color: '#1F1F1F', fontSize: 24, lineHeight: 32, letterSpacing: -0.48, includeFontPadding: false },
  statUnit: { fontFamily: 'Pretendard-Regular', fontSize: 14, lineHeight: 22, letterSpacing: -0.28 },
  infoList: { backgroundColor: '#FFFFFF', borderRadius: 8, overflow: 'hidden' },
  infoRow: { paddingLeft: 16, paddingRight: 12, minHeight: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  rowBorder: { minHeight: 57, borderBottomWidth: 1, borderBottomColor: '#F2F2F4' },
  infoLabel: { fontFamily: 'Pretendard-Regular', color: '#535353', fontSize: 16, lineHeight: 24, letterSpacing: -0.32, includeFontPadding: false },
  infoRight: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1, marginLeft: 16 },
  infoValue: { paddingRight: 2, fontFamily: 'Pretendard-SemiBold', color: '#1F1F1F', flexShrink: 1, fontSize: 16, lineHeight: 24, letterSpacing: -0.32, includeFontPadding: false },
  settingToggleRow: { marginTop: 12, borderRadius: 8, backgroundColor: '#FFFFFF', paddingHorizontal: 16, minHeight: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  toggleTrack: { width: 44, height: 24, borderRadius: 12, padding: 2, backgroundColor: '#D9D9D9' },
  toggleOn: { backgroundColor: '#2060DF', alignItems: 'flex-end' },
  toggleThumb: { width: 20, height: 20, borderRadius: 10, backgroundColor: '#FFFFFF' },
  accountGroup: { marginTop: 14, backgroundColor: '#FFFFFF', borderRadius: 8, overflow: 'hidden' },
  accountRow: { paddingHorizontal: 16, minHeight: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  thinDivider: { height: 1, backgroundColor: '#F2F2F4' },
  withdrawText: { fontFamily: 'Pretendard-Regular', color: '#BA0527', fontSize: 16, lineHeight: 24, letterSpacing: -0.32, includeFontPadding: false },
  genderRow: {
    flexDirection: 'row',
    gap: 10,
  },
  genderOptionCard: {
    flex: 1,
    alignItems: 'center',
  },
  bodySpecGroup: {
    gap: 14,
  },
  bodySpecField: {
    gap: 6,
  },
  bodySpecLabel: {
    fontFamily: 'Pretendard-SemiBold',
    color: '#535353',
    fontSize: 14, lineHeight: 22, letterSpacing: -0.28, includeFontPadding:false,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    justifyContent: 'flex-end',
  },
  modalDismissArea: {
    flex: 1,
  },
  fullSheetContainer: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    paddingHorizontal: 16,
    paddingTop: 24,
  },
  withdrawSheetContainer: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  sheetHandle: {
    alignSelf: 'center',
    width: 48,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#E4E4E7',
    marginBottom: 16,
  },
  sheetBody: {
    flex: 1,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  sheetTitle: {
    fontFamily: 'Pretendard-SemiBold',
    color: '#1F1F1F',
    fontSize: 24, lineHeight: 32, letterSpacing: -0.48, includeFontPadding:false,
  },
  sheetCloseButton: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetCloseText: {
    fontSize: 20,
    fontFamily: 'Pretendard-Regular',
    color: '#535353',
  },
  sheetContent: {
    flex: 1,
  },
  sheetFooter: {
    marginHorizontal:-16,padding:16,
  },
  inputBox: {
    height: 52,
    borderRadius: 8,
    backgroundColor: '#F2F2F2',
    borderWidth: 2,
    borderColor: 'transparent',
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
  },
  inputBoxFocused: {
    backgroundColor: '#FFFFFF',
    borderColor: '#3677F8',
  },
  inputBoxError: {
    backgroundColor: '#FFFFFF',
    borderColor: '#BA0527',
  },
  inputField: {
    flex: 1,
    fontFamily: 'Pretendard-Regular',
    color: '#1F1F1F',
    paddingVertical: 0,
    fontSize: 16, lineHeight: 24, letterSpacing: -0.32, includeFontPadding:false,
  },
  clearButton: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#727272',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
  },
  clearButtonText: {
    fontSize: 11,
    fontFamily: 'Pretendard-SemiBold',
    color: '#FFFFFF',
  },
  inlineErrorText: {
    marginTop: 8,
    marginLeft: 4,
    fontSize: 13,
    fontFamily: 'Pretendard-Regular',
    color: '#BA0527',
  },
  optionGroup: {
    gap: 8,
  },
  optionCard: {
    height: 52,
    borderRadius: 8,
    backgroundColor: '#F2F2F2',
    borderWidth: 2,
    borderColor: 'transparent',
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  optionCardSelected: {
    borderColor: '#3677F8',
    backgroundColor: '#F0F5FF',
  },
  optionRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  goalIcon: {
    width: 24,
    height: 24,
  },
  optionCardText: {
    fontFamily: 'Pretendard-SemiBold',
    color: '#1F1F1F',
    fontSize: 16, lineHeight: 24, letterSpacing: -0.32, includeFontPadding:false,
  },
  optionCardTextSelected: {
    fontFamily: 'Pretendard-SemiBold',
    color: '#2060DF',
  },
  beginnerBadge: {
    backgroundColor: '#DCE9FF',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  beginnerBadgeText: {
    fontFamily: 'Pretendard-SemiBold',
    color: '#2060DF',
    fontSize: 13, lineHeight: 18, letterSpacing: -0.26, includeFontPadding:false,
  },
  logoutOptionCard: {
    backgroundColor: '#FEF2F2',
  },
  logoutOptionText: {
    fontSize: 15,
    fontFamily: 'Pretendard-SemiBold',
    color: '#BA0527',
  },
  withdrawNoticeBox: {
    backgroundColor: '#FEF2F2',
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 8,
  },
  withdrawNoticeTitle: {
    fontSize: 14,
    fontFamily: 'Pretendard-SemiBold',
    color: '#991B1B',
    marginBottom: 2,
  },
  withdrawNoticeItem: {
    fontSize: 14,
    lineHeight: 20,
    fontFamily: 'Pretendard-Regular',
    color: '#7F1D1D',
    letterSpacing: -0.2,
  },
  withdrawErrorText: {
    marginTop: 12,
    fontSize: 14,
    lineHeight: 19,
    fontFamily: 'Pretendard-Regular',
    color: '#BA0527',
  },
  withdrawButtonRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 22,
  },
  withdrawCancelButton: {
    flex: 1,
    height: 52,
    borderRadius: 26,
    backgroundColor: '#F4F4F5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  withdrawCancelButtonText: {
    fontSize: 15,
    fontFamily: 'Pretendard-SemiBold',
    color: '#111111',
    letterSpacing: -0.2,
  },
  withdrawConfirmButton: {
    flex: 1,
    height: 52,
    borderRadius: 26,
    backgroundColor: '#BA0527',
    alignItems: 'center',
    justifyContent: 'center',
  },
  withdrawButtonDisabled: {
    opacity: 0.6,
  },
  withdrawConfirmButtonText: {
    fontSize: 15,
    fontFamily: 'Pretendard-SemiBold',
    color: '#FFFFFF',
    letterSpacing: -0.2,
  },
  saveButton: {
    height: 52,
    borderRadius: 8,
    backgroundColor: '#2060DF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveButtonDisabled: {
    opacity: 0.6,
  },
  saveErrorText: {
    marginTop: 12,
    fontSize: 14,
    lineHeight: 19,
    fontFamily: 'Pretendard-Regular',
    color: '#BA0527',
  },
  saveButtonText: {
    fontFamily: 'Pretendard-SemiBold',
    color: '#FFFFFF',
    fontSize: 16, lineHeight: 24, letterSpacing: -0.32, includeFontPadding:false,
  },
  pressed: {
    opacity: 0.75,
  },
});
