import React from 'react';
import { createStackNavigator, TransitionPresets } from '@react-navigation/stack';
import WelcomeScreen from '../screens/auth/WelcomeScreen';
import LoginScreen from '../screens/auth/LoginScreen';
import SignupScreen from '../screens/auth/SignupScreen';
import BottomTabNavigator from './BottomTabNavigator';
import ChatbotScreen from '../screens/ChatbotScreen';
import PaywallScreen from '../screens/PaywallScreen';
import SettingsScreen from '../screens/SettingsScreen';
import PurchaseHistoryScreen from '../screens/PurchaseHistoryScreen';
import { useAuth } from '../context/AuthContext';
import { View, ActivityIndicator, Platform } from 'react-native';
import { Colors } from '../theme/colors';

const Stack = createStackNavigator();

export default function AppNavigator() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: Colors.background }}>
        <ActivityIndicator size="large" color={Colors.primary} />
      </View>
    );
  }

  return (
    <Stack.Navigator
      detachInactiveScreens={false}
      screenOptions={{
        headerShown: false,
        cardStyle: { flex: 1, backgroundColor: Colors.background },
        gestureEnabled: true,
        ...TransitionPresets.SlideFromRightIOS,
      }}
    >
      {!user ? (
        <>
          <Stack.Screen name="Welcome" component={WelcomeScreen} />
          <Stack.Screen name="Login" component={LoginScreen} />
          <Stack.Screen name="Signup" component={SignupScreen} />
        </>
      ) : (
        <>
          <Stack.Screen name="MainTabs" component={BottomTabNavigator} />
          <Stack.Screen name="Settings" component={SettingsScreen} />
          <Stack.Screen name="PurchaseHistory" component={PurchaseHistoryScreen} />
          
          <Stack.Screen 
            name="Chatbot" 
            component={ChatbotScreen} 
            options={{
              presentation: 'modal',
              ...(Platform.OS === 'ios'
                ? TransitionPresets.ModalPresentationIOS
                : TransitionPresets.FadeFromBottomAndroid),
            }}
          />
          <Stack.Screen 
            name="Paywall" 
            component={PaywallScreen} 
            options={{
              presentation: 'fullScreenModal',
              ...TransitionPresets.ModalSlideFromBottomIOS,
            }}
          />
        </>
      )}
    </Stack.Navigator>
  );
}
