import { Image } from 'expo-image';
import { useFonts } from 'expo-font';
import { useEffect, useRef, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { formatYearMonth, isSameYearMonth, type YearMonth } from './calendar';

interface MonthPickerModalProps {
  visible: boolean;
  value: YearMonth;
  options: YearMonth[];
  onConfirm: (value: YearMonth) => void;
  onClose: () => void;
}

const ITEM_HEIGHT = 48;
const VISIBLE_ITEMS = 5;
const SIDE_ITEMS = (VISIBLE_ITEMS - 1) / 2;

function clampIndex(index: number, length: number) {
  return Math.min(Math.max(index, 0), length - 1);
}

/** 가운데 항목이 선택되는 연도·월 휠 (Figma: 가운데 굵게, 멀어질수록 흐리게) */
export function MonthPickerModal({ visible, value, options, onConfirm, onClose }: MonthPickerModalProps) {
  const insets = useSafeAreaInsets();
  useFonts({'Pretendard-Regular':require('../../../assets/fonts/Pretendard-Regular.otf'),'Pretendard-SemiBold':require('../../../assets/fonts/Pretendard-SemiBold.otf')});
  const scrollRef = useRef<ScrollViewInstance>(null);
  const valueIndex = Math.max(
    0,
    options.findIndex((option) => isSameYearMonth(option, value))
  );
  const [centerIndex, setCenterIndex] = useState(valueIndex);

  // 열 때마다 현재 선택된 월에서 시작
  useEffect(() => {
    if (visible) setCenterIndex(valueIndex);
  }, [visible, valueIndex]);

  const indexOf = (event: NativeSyntheticEvent<NativeScrollEvent>) =>
    clampIndex(Math.round(event.nativeEvent.contentOffset.y / ITEM_HEIGHT), options.length);

  const scrollToIndex = (index: number, animated: boolean) => {
    scrollRef.current?.scrollTo({ y: index * ITEM_HEIGHT, animated });
    setCenterIndex(index);
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
      <Pressable style={StyleSheet.absoluteFill} accessibilityLabel="닫기" onPress={onClose} />
      <View style={[styles.sheet, { paddingBottom: insets.bottom }]}>
        <View style={styles.header}>
        <Text style={styles.title} accessibilityRole="header">
          월 선택
        </Text>
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="닫기" style={({pressed})=>[styles.close,pressed&&styles.pressed]}>
          <Image source={require('../../../assets/images/home/navigation/picker-close.svg')} style={{width:44,height:44}}/>
        </Pressable>
        </View>
        <Text style={styles.description}>확인할 운동 기록의 월을 선택해 주세요.</Text>
        <View style={styles.wheel}>
          <View pointerEvents="none" style={styles.selection}/>

          <ScrollView
            ref={scrollRef}
            showsVerticalScrollIndicator={false}
            snapToInterval={ITEM_HEIGHT}
            decelerationRate="fast"
            scrollEventThrottle={16}
            contentContainerStyle={styles.wheelContent}
            onLayout={() => scrollRef.current?.scrollTo({ y: valueIndex * ITEM_HEIGHT, animated: false })}
            onScroll={(event) => setCenterIndex(indexOf(event))}
            onMomentumScrollEnd={(event) => setCenterIndex(indexOf(event))}>
            {options.map((option, index) => {
              const distance = Math.abs(index - centerIndex);
              return (
                <Pressable
                  key={`${option.year}-${option.month}`}
                  accessibilityRole="button"
                  accessibilityLabel={formatYearMonth(option)}
                  accessibilityState={{ selected: distance === 0 }}
                  style={({pressed})=>[styles.item,pressed&&styles.pressed]}
                  onPress={() => scrollToIndex(index, true)}>
                  <Text
                    style={[
                      styles.itemText,
                      distance === 0 ? styles.itemCenter : distance === 1 ? styles.itemNear : styles.itemFar,
                    ]}>
                    {formatYearMonth(option)}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            onPress={onClose}
            style={({ pressed }) => [styles.action, styles.cancel, pressed && styles.pressed]}>
            <Text style={styles.cancelText}>취소</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => onConfirm(options[centerIndex])}
            style={({ pressed }) => [styles.action, styles.confirm, pressed && styles.pressed]}>
            <Text style={styles.confirmText}>확인</Text>
          </Pressable>
        </View>
      </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop:{flex:1,backgroundColor:'rgba(0,0,0,0.6)',justifyContent:'flex-end'},
  sheet:{backgroundColor:'#FAFAFA',borderTopLeftRadius:16,borderTopRightRadius:16,overflow:'hidden',paddingTop:24,paddingHorizontal:16},
  header:{flexDirection:'row',alignItems:'center',justifyContent:'space-between'},
  close:{width:44,height:44},
  title:{fontFamily:'Pretendard-SemiBold',fontSize:24,lineHeight:32,letterSpacing:-0.48,color:'#1F1F1F',includeFontPadding:false},
  description:{fontFamily:'Pretendard-Regular',fontSize:14,lineHeight:22,letterSpacing:-0.28,color:'#727272',marginTop:4},
  wheel:{height:ITEM_HEIGHT*VISIBLE_ITEMS,marginTop:24},
  selection:{position:'absolute',top:ITEM_HEIGHT*SIDE_ITEMS,left:0,right:0,height:ITEM_HEIGHT,borderRadius:8,backgroundColor:'#F0F5FF',borderWidth:1,borderColor:'#DCE9FF'},
  wheelContent:{paddingVertical:ITEM_HEIGHT*SIDE_ITEMS},
  item:{height:ITEM_HEIGHT,alignItems:'center',justifyContent:'center'},
  itemText:{fontFamily:'Pretendard-SemiBold',fontSize:16,lineHeight:24,letterSpacing:-0.32,includeFontPadding:false},
  itemCenter:{fontSize:20,lineHeight:28,letterSpacing:-0.4,color:'#2060DF'},
  itemNear:{color:'#727272'},
  itemFar:{color:'#B8B8B8'},
  actions:{flexDirection:'row',gap:8,marginTop:8,marginHorizontal:-16,padding:16},
  action:{flex:1,height:52,borderRadius:8,alignItems:'center',justifyContent:'center'},
  cancel:{backgroundColor:'#F2F2F2'},confirm:{backgroundColor:'#2060DF'},
  cancelText:{fontFamily:'Pretendard-SemiBold',fontSize:16,lineHeight:24,letterSpacing:-0.32,color:'#535353'},
  confirmText:{fontFamily:'Pretendard-SemiBold',fontSize:16,lineHeight:24,letterSpacing:-0.32,color:'#FFFFFF'},
  pressed:{opacity:0.65},
});
