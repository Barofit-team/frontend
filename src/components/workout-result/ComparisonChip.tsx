import { Text, View } from 'react-native';
export function ComparisonChip({delta, detail=false}:{delta?:number;detail?:boolean}) {
 const positive=delta!==undefined&&delta>0, negative=delta!==undefined&&delta<0;
 const color=positive?'#2060DF':negative?'#D50032':delta===0?'#727272':'#A66A00';
 const backgroundColor=positive?'#DCE9FF':negative?'#FFEDF2':delta===0?'#F2F2F2':'#FFF3CB';
 const value=delta===undefined?'신규':delta===0?'-':`${delta>0?'+':''}${delta}`;
 return <View style={{backgroundColor,borderRadius:8,paddingHorizontal:8,paddingVertical:4,minWidth:40,alignItems:'center'}}><Text style={{color,fontFamily:'Pretendard-SemiBold',fontSize:13,lineHeight:18}}>{detail&&delta!==undefined&&delta!==0?`이전보다 ${value}점${positive?' 성장':''}`:value}</Text></View>;
}
