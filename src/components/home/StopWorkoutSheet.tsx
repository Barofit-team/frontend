import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
export function StopWorkoutSheet({visible,busy,onClose,onStop,replaceWorkout=false}:{visible:boolean;busy:boolean;onClose:()=>void;onStop:()=>void;replaceWorkout?:boolean}) {
 const insets=useSafeAreaInsets();
 return <Modal visible={visible} transparent animationType="slide" onRequestClose={()=>{if(!busy)onClose()}}>
  <View style={styles.backdrop}>
   <Pressable style={StyleSheet.absoluteFill} onPress={onClose} disabled={busy} accessibilityLabel="돌아가기"/>
   <View style={[styles.sheet,{paddingBottom:insets.bottom+16}]}>
    <View style={styles.copy}><Text style={styles.title}>{replaceWorkout?'새로운 운동을 시작할까요?':'진행 중인 운동을 중단할까요?'}</Text><Text style={styles.body}>{replaceWorkout?'임시 저장된 오늘 운동 기록이 있어요.\n새 루틴으로 시작하면 기록이 초기화돼요.':'중단 시 임시 저장된 오늘의 기록은 초기화돼요.\n다른 루틴을 고르면 처음부터 시작할 수 있어요.'}</Text></View>
    <View style={styles.actions}>
     <Pressable accessibilityRole="button" disabled={busy} onPress={onStop} style={({pressed})=>[styles.button,pressed&&styles.pressed,busy&&{opacity:0.6}]}>{busy?<ActivityIndicator color="#FFFFFF"/>:<Text style={styles.primary}>{replaceWorkout?'시작하기':'중단하기'}</Text>}</Pressable>
     <Pressable accessibilityRole="button" disabled={busy} onPress={onClose} style={({pressed})=>[styles.button,{backgroundColor:'transparent'},pressed&&styles.pressed]}><Text style={styles.secondary}>돌아가기</Text></Pressable>
    </View>
   </View>
  </View>
 </Modal>;
}
const styles=StyleSheet.create({backdrop:{flex:1,backgroundColor:'rgba(0,0,0,0.6)',justifyContent:'flex-end'},sheet:{backgroundColor:'#FAFAFA',borderTopLeftRadius:16,borderTopRightRadius:16,paddingTop:24,paddingHorizontal:16,gap:48},copy:{paddingHorizontal:6,gap:8},title:{fontFamily:'Pretendard-SemiBold',fontSize:24,lineHeight:32,letterSpacing:-0.48,color:'#1F1F1F',includeFontPadding:false},body:{fontFamily:'Pretendard-Regular',fontSize:16,lineHeight:24,letterSpacing:-0.32,color:'#535353',includeFontPadding:false},actions:{gap:8},button:{height:52,borderRadius:8,backgroundColor:'#2060DF',alignItems:'center',justifyContent:'center'},primary:{fontFamily:'Pretendard-SemiBold',fontSize:16,lineHeight:24,color:'#FFFFFF'},secondary:{fontFamily:'Pretendard-SemiBold',fontSize:16,lineHeight:24,color:'#535353'},pressed:{opacity:0.7}});
