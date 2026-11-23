import { Text, TextInput, View } from "react-native";

interface NotesFieldProps {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder: string;
  testID: string;
}

export function NotesField({
  label,
  value,
  onChangeText,
  placeholder,
  testID,
}: NotesFieldProps) {
  return (
    <View className="mb-6">
      <Text className="text-base font-semibold text-content-primary dark:text-content-dark-primary mb-3">
        {label}
      </Text>
      <TextInput
        testID={testID}
        className="rounded-card-lg px-4 py-3 text-base bg-surface-secondary dark:bg-surface-dark-secondary text-content-primary dark:text-content-dark-primary"
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor="#9CA3AF"
        accessibilityLabel={label}
        multiline
        numberOfLines={3}
        textAlignVertical="top"
        style={{ minHeight: 80 }}
      />
    </View>
  );
}
