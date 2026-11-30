import { Image } from 'expo-image';
import { View } from 'react-native';
/** Original F03 illustration; sizing is controlled by the responsive stage. */
export function DevicePlacementGuide(){return <View style={{flex:1,alignSelf:'stretch',alignItems:'center',justifyContent:'center'}} accessibilityElementsHidden><Image source={require('../../../assets/images/preparation/place-device.svg')} style={{width:'100%',height:'100%'}} contentFit="contain" accessible={false}/></View>}
