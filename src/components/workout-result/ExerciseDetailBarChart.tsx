import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Card } from '@/components/ui/Card';
import { formatScore, formatShortDate } from './format';
import { reportTheme } from './reportTheme';

export function ExerciseDetailBarChart({todayScore,todayDate,previousScore,previousDate}:{todayScore?:number;todayDate:string;previousScore?:number;previousDate?:string}) {
 const [width,setWidth]=useState(0);
 const rows=[{label:'이전',date:previousDate,score:previousScore},{label:'오늘',date:todayDate,score:todayScore}].filter(r=>r.score!==undefined);
 // Leave room after 100 for the value chip; the chip follows the bar's true endpoint.
 const plotWidth=Math.max(0,width-48);
 return <Card style={reportTheme.card}>
  <Text style={styles.title}>최근 기록과 비교</Text>
  {rows.length ? <View style={styles.chart}>
   <View style={styles.labels}>{rows.map(r=><View key={r.label} style={styles.label}><Text style={[styles.rowLabel,r.label==='오늘'&&styles.current]}>{r.label}</Text><Text style={[styles.date,r.label==='오늘'&&styles.current]}>{r.date?formatShortDate(r.date):''}</Text></View>)}</View>
   <View style={{flex:1}} onLayout={e=>setWidth(e.nativeEvent.layout.width)}>
    <View style={{height:rows.length*48,marginHorizontal:0}}>
     {[0,25,50,75,100].map(t=><View key={t} style={{position:'absolute',left:plotWidth*t/100,top:0,bottom:0,width:1,backgroundColor:'#F2F2F2'}}/>)}
     {rows.map(r=>{const current=r.label==='오늘';const length=plotWidth*Math.min(100,Math.max(0,r.score!))/100;return <View key={r.label} style={styles.barRow}>
       <View style={[styles.bar,{width:length,backgroundColor:current?'#6298FF':'#B8B8B8'}]}/>
       <View style={[styles.pill,{left:length+4,backgroundColor:current?'#DCE9FF':'#F2F2F2'}]}><Text style={[styles.value,{color:current?'#2060DF':'#727272'}]}>{formatScore(r.score!)}</Text></View>
      </View>})}
    </View>
    <View style={{height:20,marginTop:4}}>{[0,25,50,75,100].map(t=><Text key={t} style={[styles.tick,{left:plotWidth*t/100-16}]}>{t}</Text>)}</View>
   </View>
  </View>:<Text style={styles.empty}>비교할 자세 점수 기록이 아직 없어요.</Text>}
 </Card>;
}
const styles=StyleSheet.create({
 title:{fontFamily:'Pretendard-SemiBold',fontSize:16,lineHeight:24,letterSpacing:-0.32,color:'#727272',includeFontPadding:false},
 chart:{marginTop:16,flexDirection:'row'},labels:{width:40},label:{height:48,justifyContent:'center'},rowLabel:{fontFamily:'Pretendard-SemiBold',fontSize:13,lineHeight:18,color:'#727272',textAlign:'center'},date:{fontFamily:'Pretendard-Regular',fontSize:12,lineHeight:16,color:'#727272',textAlign:'center'},current:{color:'#1F1F1F'},
 barRow:{height:48,justifyContent:'center'},bar:{height:20,borderTopRightRadius:4,borderBottomRightRadius:4},pill:{position:'absolute',top:13,width:40,height:22,borderRadius:8,alignItems:'center',justifyContent:'center'},value:{fontFamily:'Pretendard-SemiBold',fontSize:14,lineHeight:22,includeFontPadding:false},tick:{position:'absolute',width:32,textAlign:'center',fontFamily:'Pretendard-Regular',fontSize:12,lineHeight:16,color:'#959595'},empty:{fontFamily:'Pretendard-Regular',fontSize:14,lineHeight:22,color:'#727272',marginTop:16},
});
