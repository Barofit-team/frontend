import { Image } from 'expo-image';
import { StyleSheet } from 'react-native';

const sources = {
  usage: require('@/assets/images/chat/usage.svg'),
  history: require('@/assets/images/chat/history.svg'),
  back: require('@/assets/images/chat/back.svg'),
  close: require('@/assets/images/chat/close.svg'),
  down: require('@/assets/images/chat/down.svg'),
  chevron: require('@/assets/images/chat/chevron.svg'),
  send: require('@/assets/images/chat/send.svg'),
};
export function ChatIcon({ name }: { name: keyof typeof sources }) {
  return <Image source={sources[name]} style={[styles.icon, name === 'send' && styles.send]} contentFit="contain" accessible={false} />;
}
const styles = StyleSheet.create({ icon: { width: 24, height: 24 }, send: { transform: [{ rotate: '-90deg' }] } });
